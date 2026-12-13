import { closeOf } from './src/close.mjs';

const { month, total, offices } = closeOf(process.argv[2]);
for (const o of offices) console.log(`${o.office}: ${o.total.toFixed(2)} EUR${o.rateFrom === month ? '' : ` (at the ${o.rateFrom} rate)`}`);
console.log(`${month}: ${total.toFixed(2)} EUR`);
