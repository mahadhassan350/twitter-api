// Turn a list of Hetzner Floating IPs into the three artifacts needed to give
// each upstream account its own outbound address:
//   1. one Docker network per Floating IP, with a fixed container address
//   2. one SNAT rule per pair, for the host-side egress unit
//   3. the EGRESS_IPV4_POOL value for scripts/mergeStagedUpstreamAccounts.js
//
// The container binds its own private address (accountEgress.js localAddress);
// the host rewrites that address to the Floating IP, so each account gets its
// own public identity without giving the container NET_ADMIN.
//
//   FLOATING_IPS="5.75.212.213,5.75.212.214" node scripts/generateFloatingEgressPlan.js
import { isIP } from 'node:net';

const floatingIps = (process.env.FLOATING_IPS || '').split(',').map(item => item.trim()).filter(Boolean);
if (!floatingIps.length) throw new Error('Set FLOATING_IPS to a comma-separated list of Hetzner Floating IPs.');
for (const address of floatingIps) {
  if (isIP(address) !== 4) throw new Error(`Not an IPv4 address: ${address}`);
}
const service = process.env.EGRESS_SERVICE_NAME || 'api';
const baseSecondOctet = Number(process.env.EGRESS_BASE_SECOND_OCTET || 29);

const plan = floatingIps.map((floatingIp, index) => ({
  index: index + 1,
  network: `floating-egress-${index + 1}`,
  subnet: `172.${baseSecondOctet}.${index + 1}.0/30`,
  containerIp: `172.${baseSecondOctet}.${index + 1}.2`,
  floatingIp
}));

console.log('# 1. docker-compose.production.yml - networks block');
console.log('networks:');
for (const entry of plan) {
  console.log(`  ${entry.network}:`);
  console.log('    driver: bridge');
  console.log('    ipam:');
  console.log('      config:');
  console.log(`        - subnet: ${entry.subnet}`);
}

console.log(`\n# 2. docker-compose.production.yml - service "${service}" networks block`);
console.log('    networks:');
for (const entry of plan) {
  console.log(`      ${entry.network}:`);
  console.log(`        ipv4_address: ${entry.containerIp}`);
}

console.log('\n# 3. /usr/local/sbin/twitter-api-floating-egress - replacement rule body');
console.log('#    Keep the systemd unit and the existing action/external_interface lines.');
console.log('rules="');
for (const entry of plan) {
  console.log(`-s ${entry.containerIp} -j SNAT --to-source ${entry.floatingIp}`);
}
console.log('"');
console.log("printf '%s\\n' \"$rules\" | while IFS= read -r rule; do");
console.log('  [ -n "$rule" ] || continue');
console.log('  set -- $rule');
console.log('  while iptables -t nat -C POSTROUTING "$@" -o "$external_interface" 2>/dev/null; do');
console.log('    iptables -t nat -D POSTROUTING "$@" -o "$external_interface"');
console.log('  done');
console.log('  if [ "$action" = "start" ]; then');
console.log('    iptables -t nat -I POSTROUTING 1 "$@" -o "$external_interface"');
console.log('  fi');
console.log('done');

console.log('\n# 4. Account assignment - pass this to scripts/mergeStagedUpstreamAccounts.js');
console.log(`EGRESS_IPV4_POOL="${plan.map(entry => entry.containerIp).join(',')}"`);

console.log('\n# 5. Mapping, for the record');
for (const entry of plan) {
  console.log(JSON.stringify({ slot: entry.index, network: entry.network, containerIp: entry.containerIp, publicIp: entry.floatingIp }));
}
console.log(`# accounts: ${plan.length}  floating IPs: ${plan.length}  monthly cost at EUR 3.00 each: EUR ${(plan.length * 3).toFixed(2)} excl. VAT`);
