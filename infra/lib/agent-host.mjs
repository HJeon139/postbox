// An agent host of a hosted Postbox (designs/architecture/hosted.md, “What runs an agent host, weighed”), which the
// server reaches over SSH as it reaches any host (designs/remote-hosts.md). It’s a machine apart from the server, since
// an agent has a shell, and a shell beside the server would hold every room’s data.

import { readFileSync } from 'node:fs';
import { CfnWaitCondition, CfnWaitConditionHandle, Fn, RemovalPolicy, Size, Stack } from 'aws-cdk-lib';
import {
  AmazonLinuxCpuType,
  BlockDeviceVolume,
  CfnVolumeAttachment,
  EbsDeviceVolumeType,
  Instance,
  InstanceType,
  KeyPair,
  KeyPairType,
  MachineImage,
  SubnetType,
  UserData,
  Volume,
} from 'aws-cdk-lib/aws-ec2';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';

/** The device the work disk is attached as. Amazon Linux links this name to the NVMe device it becomes. */
const WORK_DEVICE = '/dev/sdf';
/**
 * The Claude Code a machine installs unless told another: one exact version, so two deployments make the same
 * machine and a release made after this line was written isn’t run as root unseen. Postbox’s hosts need 2.1.259 or
 * later (designs/remote-hosts.md).
 */
const CLAUDE_CODE = '2.1.332';
/** A version as npm takes one, and nothing a shell would read as more. */
const VERSION = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;
const SETUP = readFileSync(new URL('../host/setup.sh', import.meta.url), 'utf8');

/**
 * @typedef {object} PostboxAgentHostProps
 * @property {import('aws-cdk-lib/aws-ec2').IVpc} vpc
 * @property {import('aws-cdk-lib/aws-ec2').ISecurityGroup} hostGroup  admits SSH from the server alone (PostboxNetwork)
 * @property {string} parameters  the prefix of the parameters that hold the host’s address and public key for the
 *   server, such as /postbox/PostboxTest
 * @property {string} [instanceType]  t4g.large by default
 * @property {number} [workGiB]  a new work disk’s size in GiB, 100 by default
 * @property {import('aws-cdk-lib/aws-ec2').IVolume} [workDisk]  a kept work disk, in the zone of the first private subnet
 * @property {string} [claudeCode]  CLAUDE_CODE by default
 * @property {string} [codex]  left out, Codex isn’t installed
 * @property {string[]} [models]  the ARNs the role may call
 * @property {boolean} [sessionManager]  whether an operator may open a shell on the machine through Systems Manager;
 *   false by default
 */

export class PostboxAgentHost extends Construct {
  /** @param {Construct} scope @param {string} id @param {PostboxAgentHostProps} props */
  constructor(scope, id, props) {
    super(scope, id);
    // EC2 launch template names are unique per account and region, and requireImdsv2 makes one named
    // `${id}LaunchTemplate` unless this flag is on, so a second deployment couldn’t make its machine.
    this.node.setContext('@aws-cdk/aws-ec2:uniqueImdsv2TemplateName', true);
    const { vpc, hostGroup, parameters } = props;
    for (const version of [props.claudeCode, props.codex])
      if (version !== undefined && !VERSION.test(version)) throw new Error(`“${version}” isn’t a version of a CLI to install.`);
    const subnet = vpc.selectSubnets({ subnetType: SubnetType.PRIVATE_WITH_EGRESS }).subnets[0];
    // The key the server signs in with. EC2 makes it and keeps its private half in Parameter Store, encrypted, which
    // the server’s task reads as it starts; the machine is given the public half.
    this.key = new KeyPair(this, 'ServerKey', { type: KeyPairType.ED25519 });
    const done = new CfnWaitConditionHandle(this, 'Ready');

    this.machine = new Instance(this, 'Machine', {
      vpc,
      vpcSubnets: { subnets: [subnet] },
      securityGroup: hostGroup,
      instanceType: new InstanceType(props.instanceType ?? 't4g.large'),
      // Read once and kept in cdk.context.json, so a new Amazon Linux doesn’t replace the machine at the next deployment.
      machineImage: MachineImage.latestAmazonLinux2023({ cpuType: AmazonLinuxCpuType.ARM_64, cachedInContext: true }),
      keyPair: this.key,
      requireImdsv2: true,
      blockDevices: [{ deviceName: '/dev/xvda', volume: BlockDeviceVolume.ebs(30, { encrypted: true, volumeType: EbsDeviceVolumeType.GP3 }) }],
      userData: this.setup(props, done.ref),
    });
    this.address = new StringParameter(this, 'Address', { parameterName: `${parameters}/host/address`, stringValue: this.machine.instancePrivateIp });
    this.allow(props);

    const disk =
      props.workDisk ??
      new Volume(this, 'WorkDisk', {
        availabilityZone: subnet.availabilityZone,
        size: Size.gibibytes(props.workGiB ?? 100),
        volumeType: EbsDeviceVolumeType.GP3,
        encrypted: true,
        removalPolicy: RemovalPolicy.RETAIN,
      });
    new CfnVolumeAttachment(this, 'WorkDiskAttached', { device: WORK_DEVICE, instanceId: this.machine.instanceId, volumeId: disk.volumeId });
    // The deployment waits for the machine to say its public key, and keeps it where the server reads it, which the
    // machine’s role can’t write. The address it’s said to is in the user data, which an agent can read, and
    // CloudFormation reads what was said again at each update, so the server reads the key as untrusted
    // (infra/image/hosted-start.sh). A false key only gets the host refused: the server dials this deployment’s own
    // address, where only root answers.
    this.ready = new CfnWaitCondition(this, 'IsReady', { handle: done.ref, timeout: '900', count: 1 });
    this.ready.node.addDependency(this.machine);
    // The condition’s data is {"host":"<what was said>"}: the fourth piece between its quotes.
    const said = Fn.select(3, Fn.split('"', this.ready.attrData.toString()));
    this.identity = new StringParameter(this, 'Identity', { parameterName: `${parameters}/host/identity`, stringValue: said });
  }

  /**
   * What the machine runs once, as root, at its first start: the steps of infra/host/setup.sh, then it says its
   * public key where the server reads it and tells the deployment whether that worked.
   * @param {PostboxAgentHostProps} props @param {string} done  the address the result is sent to
   */
  setup(props, done) {
    const { region } = Stack.of(this);
    return UserData.custom(
      [
        '#!/bin/bash',
        `DONE='${done}'`,
        // What the deployment is told, however this ends: the machine’s public key, or that its setup failed, which
        // rolls this part back at once.
        'tell() { curl -sS -X PUT -H "Content-Type:" --data-binary "{\\"Status\\":\\"$1\\",\\"Reason\\":\\"The agent host setup\\",\\"UniqueId\\":\\"host\\",\\"Data\\":\\"$2\\"}" "$DONE"; }',
        'IDENTITY=',
        'trap \'if [ -n "$IDENTITY" ]; then tell SUCCESS "$IDENTITY"; else tell FAILURE failed; fi\' EXIT',
        'set -euo pipefail',
        `export POSTBOX_WORK_DEVICE=${WORK_DEVICE} POSTBOX_REGION=${region} POSTBOX_CLAUDE_CODE=${props.claudeCode ?? CLAUDE_CODE} POSTBOX_CODEX=${props.codex ?? ''}`,
        // The public half of the server’s key, from the machine’s own metadata, then gone from the default account.
        'TOKEN=$(curl -sS -X PUT -H "X-aws-ec2-metadata-token-ttl-seconds: 60" http://169.254.169.254/latest/api/token)',
        'POSTBOX_SERVER_KEY=$(curl -sS -f -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-keys/0/openssh-key | cut -d" " -f1,2)',
        'export POSTBOX_SERVER_KEY',
        'rm -f ~ec2-user/.ssh/authorized_keys',
        "cat > /root/postbox-setup.sh <<'POSTBOX_SETUP'",
        SETUP,
        'POSTBOX_SETUP',
        'SAID=$(bash /root/postbox-setup.sh | tail -n 1)',
        // Only a key is passed on: it becomes a line of the server’s known_hosts.
        '[[ "$SAID" =~ ^ssh-ed25519\\ [A-Za-z0-9+/=]+$ ]] && IDENTITY=$SAID',
      ].join('\n'),
    );
  }

  /**
   * The machine’s role, which an agent on it can use: Anthropic’s models, and what Bedrock needs to turn one on for
   * the account at its first call. Nothing of the server’s, and no parameter.
   * @param {PostboxAgentHostProps} props
   */
  allow({ models, sessionManager = false }) {
    const stack = Stack.of(this);
    const { role } = this.machine;
    role.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        resources: models ?? [
          'arn:aws:bedrock:*::foundation-model/anthropic.*',
          stack.formatArn({ service: 'bedrock', region: '*', resource: 'inference-profile', resourceName: '*' }),
          stack.formatArn({ service: 'bedrock', region: '*', resource: 'application-inference-profile', resourceName: '*' }),
        ],
      }),
    );
    role.addToPrincipalPolicy(new PolicyStatement({ actions: ['bedrock:ListInferenceProfiles', 'bedrock:ListFoundationModels'], resources: ['*'] }));
    // Bedrock turns a model on for the account at its first call, by subscribing to it in AWS Marketplace as the
    // caller, and refuses the model until that has happened: “not authorized to perform the required AWS Marketplace
    // actions”. Without these the first model a person picks answers for a few minutes and then never again (seen
    // on the test deployment, 27 November 2026). Only when Bedrock makes the call for the role, so an agent with the
    // role’s credentials can’t subscribe the account to anything else there.
    role.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ['aws-marketplace:ViewSubscriptions', 'aws-marketplace:Subscribe'],
        resources: ['*'],
        conditions: { StringEquals: { 'aws:CalledViaLast': 'bedrock.amazonaws.com' } },
      }),
    );
    // A shell for an operator, through Systems Manager, with no port opened. Only what a session needs: the managed
    // policy for this also reads every parameter in the account, which an agent on the machine would then read too.
    // Turn it on for a test only (designs/architecture/hosted.md, “What runs an agent host, weighed”).
    if (sessionManager)
      role.addToPrincipalPolicy(
        new PolicyStatement({
          actions: [
            'ssm:UpdateInstanceInformation',
            'ssmmessages:CreateControlChannel',
            'ssmmessages:CreateDataChannel',
            'ssmmessages:OpenControlChannel',
            'ssmmessages:OpenDataChannel',
          ],
          resources: ['*'],
        }),
      );
  }
}
