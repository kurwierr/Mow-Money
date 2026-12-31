'use strict';
// Two players over PeerJS. The host runs the field, money and bots; the guest only drives and watches.
let peer = null, link = '', sendT = 0, shopKey = '';
const info = text => $('coopText').textContent = text;
const ok = (...v) => v.every(Number.isFinite);
const options = () => ({config:{iceServers:[{urls:['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478']}]}});

function buy(k) {
  const price = Object.hasOwn(UPGRADES, k) && PRICE[k][state[k]];
  if (!price || state.money < price) return;
  state.money -= price; state.spent += price; state[k]++;
  beep([660, 990, 1320]);
  save();
  if (shopOpen) renderShop();
}
net.buy = k => GUEST ? net.conn && net.conn.send({t:'buy', k}) : buy(k);

function invite() {
  if (!window.Peer) return info('Co-op needs an internet connection. Reload and try again.');
  if (link) {
    if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => toast('Invite link copied'), () => {});
    return;
  }
  if (location.protocol === 'file:') info('Note: a friend can only use the link from the online (GitHub Pages) version.');
  const code = 'mowmoney-' + Math.random().toString(36).slice(2, 10);
  peer = new Peer(code, options());
  peer.on('open', () => {
    link = `${location.href.split(/[?#]/)[0]}?join=${code}&mode=${EASY ? 'easy' : 'hard'}`;
    info(link); $('invite').textContent = 'Copy invite link';
  });
  peer.on('error', e => info('Co-op error: ' + e.type));
  peer.on('disconnected', () => {
    info('Lost the PeerJS server, reconnecting…');
    setTimeout(() => { if (!peer.destroyed) peer.reconnect(); }, 2000);
  });
  peer.on('connection', conn => {
    toast('A friend is connecting…');
    setTimeout(() => { if (!net.conn) info('A friend tried to join, but the direct connection did not open. Link: ' + link); }, 15000);
    conn.on('open', () => {
      if (net.conn) return conn.close(); // two players only
      save();
      const keys = Object.keys(store).filter(k => k.startsWith(PREFIX + 'c.'));
      for (let i = 0; i < keys.length; i += 500)
        conn.send({t:'map', list:keys.slice(i, i + 500).map(k => [k, store.getItem(k)])});
      conn.send({t:'start', s:state});
      net.out.length = 0; net.conn = conn;
      toast('Your friend joined'); info('Friend connected. Keep this tab visible.');
    });
    conn.on('data', d => {
      if (conn !== net.conn) return;
      if (d.t === 'buy') buy(d.k);
      if (d.t === 'pos' && ok(d.x, d.y, d.a)) net.target = {x:clamp(d.x, -EDGE, EDGE), y:clamp(d.y, -EDGE, EDGE), a:d.a};
    });
    conn.on('close', () => {
      if (conn !== net.conn) return;
      net.conn = net.target = net.last = net.other = null;
      toast('Your friend left'); info(link);
    });
  });
}

// host: mow along the path the guest has driven since the last frame
net.mowFriend = () => {
  const a = net.last, b = net.target;
  if (!b) return;
  if (a && (a.x !== b.x || a.y !== b.y || a.a !== b.a) && Math.hypot(b.x - a.x, b.y - a.y) < 600) mow(a.x, a.y, a.a, b.x, b.y, b.a);
  net.last = b;
};

// guest: apply tiles that the host reports as mown
function apply(id) {
  const sector = Math.floor(id / (N*N)), i = id % (N*N);
  const c = getChunk(sector % (2*HALF) - HALF, Math.floor(sector / (2*HALF)) - HALF);
  if (c.bits[i]) return;
  c.bits[i] = 1; c.count++; c.dirty = c.changed = true;
  if (c.canvas) paintCell(c, i);
}
function take(s) { // shared progress comes from the host, position stays local
  for (const k in state) if (!['x','y','a','muted','ach','dist'].includes(k)) state[k] = s[k];
}
function join(code) {
  const lost = text => {
    net.conn = null; setOverlay(false, true);
    $('pauseTitle').textContent = 'Co-op'; info(text);
  };
  lost('Connecting to your friend…');
  if (!window.Peer) return info('Could not load the co-op library. Check your connection and reload.');
  let conn = null;
  const timer = setTimeout(() => { // say where it got stuck
    if (net.conn) return;
    const pc = conn && conn.peerConnection;
    lost(!conn ? 'Step 1 failed: cannot reach the PeerJS server. Check VPN, ad blocker or firewall.'
      : !pc || !pc.remoteDescription ? 'Step 2 failed: the host did not answer. Is the host tab still open?'
      : `Step 3 failed: the host answered, but the direct connection did not open (${pc.iceConnectionState}).`);
  }, 15000);
  peer = new Peer(options());
  peer.on('error', e => { clearTimeout(timer); lost(`Could not connect (${e.type}). Ask for a new link.`); });
  peer.on('open', () => {
    info('Looking for the host…');
    conn = peer.connect(code, {reliable:true});
    conn.on('data', d => {
      if (d.t === 'map') for (const [k, v] of d.list) {
        store.setItem(k, v);
        const [cx, cy] = k.slice(PREFIX.length + 2).split(',').map(Number);
        paintMap(cx, cy, v === '1' ? N*N : decode(v).reduce((a, b) => a + b, 0));
      }
      if (d.t === 'start') {
        chunks.clear(); hit = null;
        take(d.s); state.x = d.s.x; state.y = clamp(d.s.y + 150, -EDGE, EDGE);
        net.conn = conn; info(''); setOverlay(false, false); toast('Connected');
      }
      if (d.t === 'tick') {
        d.cells.forEach(apply);
        take(d.s); rate = d.rate; net.target = d.p;
        bots.length = 0;
        d.bots.forEach(([x, y, a], i) => bots.push({x, y, a, sx:i}));
      }
    });
    conn.on('close', () => lost('The host disconnected.'));
  });
}

net.tick = dt => {
  if (net.target) {
    const o = net.other || (net.other = {...net.target}), t = net.target, k = Math.min(1, dt*14);
    o.moving = Math.hypot(t.x - o.x, t.y - o.y) > 1;
    o.x += (t.x - o.x)*k; o.y += (t.y - o.y)*k; o.a = t.a;
  }
  if (shopOpen) { // money can change while the shop is open
    const key = Object.keys(UPGRADES).map(k => state[k] + ':' + (state.money >= PRICE[k][state[k]])).join();
    if (key !== shopKey) { shopKey = key; renderShop(); }
  }
  sendT += dt;
  if (!net.conn || !net.conn.open || sendT < .06) return;
  sendT = 0;
  const p = {x:state.x, y:state.y, a:state.a};
  net.conn.send(GUEST ? {t:'pos', ...p}
    : {t:'tick', cells:net.out.splice(0), s:state, p, rate, bots:bots.map(b => [b.x, b.y, b.a])});
};

$('invite').onclick = invite;
$('leave').onclick = () => { location.href = location.pathname; };
if (GUEST) {
  for (const id of ['invite', 'reset', 'difficulty']) $(id).hidden = true;
  $('leave').hidden = false;
  join(params.get('join'));
}
