// A hosted Postbox on AWS (designs/architecture/hosted.md, “The test deployment on AWS”), drawn in infra/README.md. It
// puts together the network, data, edge, server and agent host constructs. Each can stand alone, and app.mjs puts each
// in a stack of its own, so one that fails rolls back alone. Postbox takes a request only with a token the load balancer
// signed for someone on its allow list (all but /health), and only the load balancer reaches the server’s port.

import { Stack } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { PostboxAgentHost } from './agent-host.mjs';
import { PostboxData } from './data.mjs';
import { PostboxEdge } from './edge.mjs';
import { PostboxNetwork } from './network.mjs';
import { PostboxServer } from './server.mjs';

/**
 * Who may sign in, by their subject at the provider. It is required and names someone: Postbox doesn’t start without
 * an allow list (#1733), and no made-up name stands in for one. `groups` is only for an OIDC provider whose
 * administrators alone set the claim: a Cognito user pool’s userinfo carries a person’s attributes, which other
 * clients of the pool may let them write, so it is refused there.
 * @typedef {{ subjects?: string[], groups?: { claim: string, any: string[] } }} Allow
 */

/**
 * Postbox’s hosted settings, as its settings file holds them (server/hosted-settings.mjs): what it checks each
 * request’s token against, and who may sign in. Nothing in it is a secret or says who anyone is.
 * @param {Construct} scope
 * @param {{ edge: PostboxEdge, signIn?: import('./sign-in.mjs').SignIn, claims?: { username: string, name: string }, allow: Allow }} props
 *   claims: the claims that hold a person’s user name and name; `email` and `name`
 */
export function hostedSettings(scope, { edge, signIn, claims = { username: 'email', name: 'name' }, allow }) {
  if (allow?.groups && !(signIn && 'oidc' in signIn))
    throw new Error(
      'A Cognito user pool can’t back “allow.groups”: its userinfo carries attributes a person may be able to write. Name people by “allow.subjects”.',
    );
  if (allow?.groups && !(allow.groups.claim && allow.groups.any?.length)) throw new Error('“allow.groups” needs both the claim to read and the groups in it.');
  if (!allow?.subjects?.length && !allow?.groups)
    throw new Error(
      'A hosted Postbox needs “allow”: who may sign in, by their subject at the provider. Deploy the edge first if the provider is new, make a person there, and name them.',
    );
  const admitted = { ...(allow.subjects?.length ? { subjects: allow.subjects } : {}), ...(allow.groups ? { groups: allow.groups } : {}) };
  return { origin: edge.origin, signIn: { provider: 'alb', region: Stack.of(scope).region, ...edge.signedBy, claims, allow: admitted } };
}

/**
 * @typedef {object} HostedPostboxProps
 * @property {{ root: string, commit?: string }} source  the clone to build from, and its commit
 * @property {import('./address.mjs').Address} address  the name people open, and its certificate
 * @property {import('./sign-in.mjs').SignIn} [signIn]  left out, a new Cognito user pool
 * @property {{ username: string, name: string }} [claims]
 * @property {Allow} allow
 * @property {import('aws-cdk-lib/aws-ec2').IVpc} [vpc]  with private subnets that reach the internet
 * @property {string} [openTo]  the CIDR that reaches the listener, everywhere by default
 * @property {import('aws-cdk-lib').Duration} [sessionTimeout]  how long a sign-in lasts, 12 hours by default
 * @property {boolean} [deletionProtection]  whether the load balancer refuses to be deleted, true by default
 * @property {false | Partial<import('./agent-host.mjs').PostboxAgentHostProps>} [agentHost]  changes to the agent host, or
 *   false to leave it out
 */

export class HostedPostbox extends Construct {
  /** @param {Construct} scope @param {string} id @param {HostedPostboxProps} props */
  constructor(scope, id, props) {
    super(scope, id);
    const { signIn, sessionTimeout, deletionProtection } = props;
    this.network = new PostboxNetwork(this, 'Network', props);
    const { vpc, balancerGroup, serverGroup, diskGroup, hostGroup } = this.network;
    this.data = new PostboxData(this, 'Data', { vpc, diskGroup });
    this.edge = new PostboxEdge(this, 'Edge', { vpc, balancerGroup, address: props.address, signIn, sessionTimeout, deletionProtection });
    const hosted = hostedSettings(this, { ...props, edge: this.edge });
    const parameters = `/postbox/${this.node.addr}`;
    this.host = props.agentHost === false ? undefined : new PostboxAgentHost(this, 'Host', { parameters, ...props.agentHost, vpc, hostGroup });
    const { targets } = this.edge;
    this.server = new PostboxServer(this, 'Server', { vpc, serverGroup, ...this.data, targets, source: props.source, hosted, host: this.host });
    this.origin = this.edge.origin;
  }
}
