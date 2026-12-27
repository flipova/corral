'use strict';
/** The same Wi-Fi: which address of this computer a phone reaches, and the firewall that stands before it. */
const os = require('node:os');
const dgram = require('node:dgram');

const VIRTUAL = /^(docker|br-|veth|virbr|vEthernet|vmnet|vboxnet|tailscale|utun|tun|tap|wg|zt)|virtual|vmware|hyper-v|wsl|vpn|loopback/i;
// network cards made by VirtualBox, VMware, Hyper-V: they lead to no phone
const VIRTUAL_MAC = /^(0a:00:27|08:00:27|00:50:56|00:0c:29|00:05:69|00:15:5d)/i;
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** The addresses on the local networks, the most likely first. `route`: the one the system goes out with. */
function localAddresses(route = '', nets = os.networkInterfaces()) {
  const all = Object.entries(nets).flatMap(([name, l]) => (l || []).map(a => ({ ...a, name }))).filter(a => (a.family === 'IPv4' || a.family === 4) && !a.internal && PRIVATE.test(a.address) && !VIRTUAL.test(a.name));
  const rank = a => (VIRTUAL_MAC.test(a.mac || '') ? 8 : 0) + (a.address === route ? 0 : 4) + (/^(wi-?fi|wlan|wl)|sans fil|wireless/i.test(a.name) ? 0 : 2) + (a.address.startsWith('192.168.') ? 0 : 1);
  return all.map((a, i) => ({ a, i, r: rank(a) })).sort((x, y) => x.r - y.r || x.i - y.i).map(x => x.a.address);
}
/** The address the system would use to reach the Internet. Nothing is sent: a UDP socket only chooses its route. */
const routeAddress = () => new Promise(resolve => {
  const s = dgram.createSocket('udp4'); let done = false; const end = v => { if (done) return; done = true; clearTimeout(timer); try { s.close(); } catch { /* closed */ } resolve(v); }; const timer = setTimeout(() => end(''), 1000);
  s.on('error', () => end('')); try { s.connect(53, '192.0.2.1', () => { try { end(s.address().address); } catch { end(''); } }); } catch { end(''); }
});
const inWsl = () => process.platform === 'linux' && /microsoft/i.test(os.release());

/**
 * Windows: lets this program receive on this port, from the local network only. The question Windows asks at the first
 * listening, once closed, leaves a rule that blocks the program, and a rule that blocks wins: those are turned off (what
 * no rule allows stays blocked).
 */
function windowsRule(program, port) {
  const q = x => "'" + String(x).replace(/'/g, "''") + "'";
  const script = ["$ErrorActionPreference = 'Stop'", '$exe = ' + q(program),
    'Get-NetFirewallApplicationFilter | Where-Object { [Environment]::ExpandEnvironmentVariables($_.Program) -eq $exe } | Get-NetFirewallRule | Where-Object { $_.Direction -eq \'Inbound\' -and $_.Action -eq \'Block\' } | Disable-NetFirewallRule',
    "Remove-NetFirewallRule -Name 'Corral-Phone' -ErrorAction SilentlyContinue",
    "New-NetFirewallRule -Name 'Corral-Phone' -DisplayName 'Corral (phone)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort " + Number(port) + ' -Program $exe -RemoteAddress LocalSubnet -Profile Any | Out-Null'].join('\n');
  // Windows itself asks for the agreement of an administrator
  const run = "$ErrorActionPreference = 'Stop'; $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','" + Buffer.from(script, 'utf16le').toString('base64') + "'; exit $p.ExitCode";
  return { script, args: ['-NoProfile', '-NonInteractive', '-Command', run] };
}
module.exports = { localAddresses, routeAddress, inWsl, windowsRule };
