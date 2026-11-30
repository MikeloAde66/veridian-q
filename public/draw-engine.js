
// ---------- Global crash banner ----------
// Installed before anything else in this file runs. If any later line in
// this script throws during initial setup (not just the storage-specific
// failures handled further down), that error used to be invisible on a
// device with no devtools open (an iPad, for instance) -- the script would
// just silently stop partway through, and whatever ran after the crash
// (including the Projects/autosave setup near the bottom of the file)
// would never execute at all. That's indistinguishable, from the user's
// side, from "nothing ever saves" -- so surface it immediately instead.
(function(){
  let shown = false;
  function showCrashBanner(detail){
    if (shown) return; shown = true;
    try{
      const bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:999999;background:#3a2a10;color:#f2d9a0;padding:10px 16px;font:12px/1.4 system-ui,sans-serif;text-align:center;border-bottom:2px solid #c5a059;';
      bar.textContent = 'Veridian Q hit an error while loading (' + detail + '). Project save/restore may not be working right now -- please screenshot this message.';
      const closeBtn = document.createElement('span');
      closeBtn.textContent = ' ✕';
      closeBtn.style.cssText = 'cursor:pointer;padding:0 6px;font-weight:bold;';
      closeBtn.addEventListener('click', ()=> bar.remove());
      bar.appendChild(closeBtn);
      (document.body || document.documentElement).appendChild(bar);
    }catch(e){ /* best-effort */ }
  }
  window.addEventListener('error', (e)=>{
    const d = (e.error && (e.error.stack || e.error.message)) || e.message || 'unknown error';
    console.error('[Veridian Q] uncaught error:', e.error || e.message, 'at', e.filename, ':', e.lineno + ':' + e.colno);
    showCrashBanner(String(d).slice(0, 180) + ' @' + (e.lineno||'?') + ':' + (e.colno||'?'));
  });
  window.addEventListener('unhandledrejection', (e)=>{
    const d = (e.reason && (e.reason.stack || e.reason.message)) || e.reason || 'unknown rejection';
    console.error('[Veridian Q] unhandled rejection:', e.reason);
    showCrashBanner('promise: ' + String(d).slice(0, 180));
  });
})();

const baseW = 1000, baseH = 1300;
const stage = document.getElementById('stage');
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d', {willReadFrequently: true});
const paperCv = document.getElementById('paperCv');
const pctx = paperCv.getContext('2d');
const refImg = document.getElementById('refImg');
const wrap = document.getElementById('canvasWrap');

// ---------- state ----------
let strokes = [];      // finished strokes -- each carries a .layer id
let current = null;    // in-progress stroke
let layers = [{id:1, name:'Layer 1', visible:true, opacity:1}]; // bottom -> top stacking order
let activeLayerId = 1;
let nextLayerId = 2;
let medium = 'graphite', variant='hb';
let color = '#1a1a1a';
let brushSize = 14;
let paperType = 'paynesgrey'; // which of the 7 SURFACES is active -- see SURFACES below

// The reference photo's own position/size on the canvas, on top of its
// default centered cover-fit. 0/0/1 reproduces the old fixed, un-adjustable
// behavior exactly -- an imported photo is never locked in place: it can be
// dragged (refOffsetX/Y, in % of the canvas) and stretched/shrunk
// (refScaleAdj, multiplies the cover-fit scale) like a layer in any other
// image editor. #stage has overflow:hidden, so moving/scaling the photo
// crops it to the canvas bounds for free -- no separate crop step needed.
let refOffsetX = 0, refOffsetY = 0, refScaleAdj = 1;
function applyRefTransform(){
  refImg.style.transform = `translate(${refOffsetX}%, ${refOffsetY}%) scale(${refScaleAdj})`;
}
function resetRefTransform(){
  refOffsetX = 0; refOffsetY = 0; refScaleAdj = 1;
  applyRefTransform();
  const sl = document.getElementById('refScaleSlider'), sv = document.getElementById('refScaleVal');
  if (sl) sl.value = 100;
  if (sv) sv.textContent = '100';
}

// Auto Paint's result is a separate, CSS-positioned <img> (#autoPaintOverlay),
// layered between the reference photo and the live strokes -- NOT baked into
// paperCv's own pixels. That's what makes the Opacity slider able to blend it
// live against the original photo underneath: at 100% the result fully covers
// the photo (what Auto Paint should look like by default), dialing down fades
// the result out and reveals the original underneath, with no re-generation
// needed. drawAutoPaintOverlayImg replays that same element -- at its current
// opacity -- into an offscreen export canvas, the same way drawReferenceImg
// already does for the reference photo, so exports match the live screen.
const autoPaintOverlay = document.getElementById('autoPaintOverlay');
// `parseFloat(el.style.opacity) || 1` silently forces full strength whenever
// the real value is exactly 0 (0 is falsy) -- the one point where "no blend,
// pure original" should be reachable. Use this everywhere instead so the
// full 0-100 range of the Opacity fader actually reaches both ends.
function opacityOf(el){
  const v = parseFloat(el.style.opacity);
  return isNaN(v) ? 1 : v;
}
function drawAutoPaintOverlayImg(ctx){
  if (!autoPaintOverlay || autoPaintOverlay.style.display === 'none' || !autoPaintOverlay.src || !autoPaintOverlay.naturalWidth) return;
  const iw = autoPaintOverlay.naturalWidth, ih = autoPaintOverlay.naturalHeight;
  const scale = Math.max(baseW/iw, baseH/ih);
  const dw = iw*scale, dh = ih*scale;
  const dx = (baseW-dw)/2, dy = (baseH-dh)/2;
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = opacityOf(autoPaintOverlay);
  ctx.drawImage(autoPaintOverlay, dx, dy, dw, dh);
  ctx.globalAlpha = prevAlpha;
}
let pressureMode = 'auto';
let lastPt = null, lastTime = 0;

// ---------- surfaces ----------
// Six real working supports, standing in for what a studio actually keeps
// on hand -- a panel, two weights of linen, watercolor stock, vellum, and
// glass for stained-glass-style abstracts. Each gets its own base tone again;
// switching surfaces changes the grain/weave pass too (drawPaper() below).
// All deterministic (seeded rnd) so screen and export match.
function paperBase(type){
  if(type==='paynesgrey')   return '#536878';  /* Payne's Grey -- default canvas */
  if(type==='birch')        return '#7d5a4d';  /* Burnt Umber -- real paint swatch, not the brighter web-color-list version */
  if(type==='linenrug')     return '#ebe4d4';  /* off-white linen */
  if(type==='belgianlinen') return '#efe9db';  /* off-white fine linen */
  if(type==='arches')       return '#f8f6ef';  /* natural white watercolor paper */
  if(type==='bristol')      return '#f8f6ef';  /* natural white bristol */
  if(type==='fabriano')    return '#f8f6ef';  /* natural white, Italian cold-press watercolor paper */
  if(type==='marble')       return '#e8e6e2';  /* bright white-grey Carrara marble */
  if(type==='crackle')      return '#d9d2c3';  /* aged cream crackle paint */
  if(type==='glass')        return '#14171c';  /* near-black, reads as clear glass under paint */
  return '#536878';
}
// ---------- real material reference photos ----------
// OpenArt-generated flat-lay macro photos, one per real-world surface --
// replacing the earlier procedural grain with an actual photograph of the
// material. Payne's Grey and Glass stay procedural: there's no real-world
// material to photograph for either of those.
const SURFACE_PHOTOS = {
  birch:        '/surfaces/wood-panel.png',
  linenrug:     '/surfaces/linen.png',
  belgianlinen: '/surfaces/fine-linen.png',
  arches:       '/surfaces/watercolor-paper.png',
  bristol:      '/surfaces/bristol.png',
  fabriano:     '/surfaces/italian-coldpress.png',
  marble:       '/surfaces/marble.png',
  crackle:      '/surfaces/crackle-paint.png',
};
const surfacePhotoImgs = {};
Object.keys(SURFACE_PHOTOS).forEach(type => {
  const img = new Image();
  img.onload = () => {
    // if this is the surface currently on screen, redraw now that the real
    // photo is ready, so it swaps in without needing a surface change
    if (paperType === type && typeof pctx !== 'undefined' && pctx) {
      drawPaper(pctx);
    }
  };
  img.src = SURFACE_PHOTOS[type];
  surfacePhotoImgs[type] = img;
});
function drawSurfacePhoto(ctx, img){
  const w = cv.width, h = cv.height;
  const scale = Math.max(w/img.naturalWidth, h/img.naturalHeight);
  const dw = img.naturalWidth*scale, dh = img.naturalHeight*scale;
  const dx = (w-dw)/2, dy = (h-dh)/2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

function drawPaper(ctx){
  ctx.save();
  // Deliberately NOT resetting the transform here: the export routine
  // pre-scales its offscreen context (octx.scale(pxW/baseW, pxH/baseH)) so
  // that drawing in baseW x baseH logical units fills whatever real pixel
  // size the chosen print preset needs. Resetting to identity here used to
  // wipe that scale out, so anything drawn with a fixed baseW x baseH size
  // (the surface photo, the grain) only ever covered the bottom-left
  // baseW x baseH *pixels* of a larger export canvas -- harmless-looking
  // with subtle procedural grain, but a hard, visible cutoff with a real
  // photo. Always draw in baseW x baseH logical units and let whatever
  // transform the caller already set up (identity on the live canvas,
  // scaled on export) do the right thing.
  const w = baseW, h = baseH;

  const photo = surfacePhotoImgs[paperType];
  if (photo && photo.complete && photo.naturalWidth > 0) {
    drawSurfacePhoto(ctx, photo);
    ctx.restore();
    return;
  }

  ctx.fillStyle = paperBase(paperType);
  ctx.fillRect(0,0,w,h);

  // deterministic grain so screen + export match
  let seed = 42;
  function rnd(){ seed = (seed*9301+49297)%233280; return seed/233280; }

  if (paperType === 'birch') {
    // wood grain: long, slightly wavy horizontal streaks of alternating warm/dark tone
    for (let i=0; i<70; i++){
      const y = rnd()*h;
      const amp = 4+rnd()*10, freq = 0.004+rnd()*0.01, dark = rnd()>0.45;
      ctx.strokeStyle = dark ? 'rgba(90,60,25,0.07)' : 'rgba(255,235,195,0.10)';
      ctx.lineWidth = 0.6+rnd()*1.8;
      ctx.beginPath();
      for (let x=0; x<=w; x+=8){ const yy = y + Math.sin(x*freq + i)*amp; if(x===0) ctx.moveTo(x,yy); else ctx.lineTo(x,yy); }
      ctx.stroke();
    }
    // occasional knot
    for (let i=0;i<3;i++){
      const kx = rnd()*w, ky = rnd()*h, kr = 6+rnd()*10;
      const g = ctx.createRadialGradient(kx,ky,0,kx,ky,kr);
      g.addColorStop(0,'rgba(70,45,18,0.22)'); g.addColorStop(1,'rgba(70,45,18,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(kx,ky,kr,0,Math.PI*2); ctx.fill();
    }
  } else if (paperType === 'linenrug' || paperType === 'belgianlinen') {
    // woven crosshatch -- rug linen is coarser/looser, Belgian linen finer/tighter
    const coarse = paperType === 'linenrug';
    const step = coarse ? 7 : 4;
    const alpha = coarse ? 0.07 : 0.045;
    ctx.lineWidth = coarse ? 1.1 : 0.7;
    ctx.strokeStyle = `rgba(70,58,34,${alpha})`;
    for (let x=0; x<w; x+=step){ ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,h); ctx.stroke(); }
    ctx.strokeStyle = `rgba(255,250,235,${alpha+0.02})`;
    for (let y=0; y<h; y+=step){ ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(w,y); ctx.stroke(); }
    const density = coarse ? 2000 : 1200;
    for (let i=0;i<density;i++){
      const x=rnd()*w, y=rnd()*h, dark=rnd()>0.5;
      ctx.fillStyle = dark ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.05)';
      ctx.beginPath(); ctx.arc(x,y,(coarse?1.3:0.7)+rnd(),0,Math.PI*2); ctx.fill();
    }
  } else if (paperType === 'arches') {
    // heavy cold-press tooth -- dense irregular fiber texture, highest density of the set
    for (let i=0;i<3000;i++){
      const x=rnd()*w, y=rnd()*h, r=0.6+rnd()*1.4, dark=rnd()>0.48;
      ctx.fillStyle = dark ? 'rgba(90,75,45,0.06)' : 'rgba(255,255,250,0.08)';
      ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill();
    }
  } else if (paperType === 'bristol') {
    // smooth vellum -- faint, sparse grain only, built for clean linework
    for (let i=0;i<500;i++){
      const x=rnd()*w, y=rnd()*h, dark=rnd()>0.5;
      ctx.fillStyle = dark ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.04)';
      ctx.beginPath(); ctx.arc(x,y,0.5+rnd()*0.6,0,Math.PI*2); ctx.fill();
    }
  } else if (paperType === 'glass') {
    // stained-glass pane: a loose leading grid over a clear/dark base, plus a
    // soft diagonal sheen -- built for bold flat color blocks between the lines
    const cols = 4+Math.floor(rnd()*2), rows = 5+Math.floor(rnd()*2);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 3;
    for (let i=1;i<cols;i++){
      const x = (w/cols)*i + (rnd()-0.5)*18;
      ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x+(rnd()-0.5)*30,h); ctx.stroke();
    }
    for (let j=1;j<rows;j++){
      const y = (h/rows)*j + (rnd()-0.5)*18;
      ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(w,y+(rnd()-0.5)*30); ctx.stroke();
    }
    const sheen = ctx.createLinearGradient(0,0,w,h);
    sheen.addColorStop(0,'rgba(255,255,255,0.05)');
    sheen.addColorStop(0.5,'rgba(255,255,255,0)');
    sheen.addColorStop(1,'rgba(255,255,255,0.03)');
    ctx.fillStyle = sheen; ctx.fillRect(0,0,w,h);
  } else {
    // fallback: original neutral grain
    const density = 900;
    for(let i=0;i<density;i++){
      const x = rnd()*w, y = rnd()*h, r = 0.8+rnd()*1.2, dark = rnd() > 0.5;
      ctx.fillStyle = dark ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)';
      ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill();
    }
  }
  ctx.restore();
}

// ---------- jitter generator (baked per point so export matches screen) ----------
function makeJitter(n){
  const arr=[];
  for(let i=0;i<n;i++){
    arr.push({dx:(Math.random()-0.5),dy:(Math.random()-0.5),r:0.3+Math.random()*0.8,a:0.3+Math.random()*0.7,rot:Math.random()*Math.PI*2});
  }
  return arr;
}

// ---------- medium stamp functions. all coords/sizes pre-scaled by caller ----------
const CHARCOAL_GRADE = {vine:{n:4,a:0.22}, compressed:{n:6,a:0.40}, hard:{n:4,a:0.16}, medium:{n:5,a:0.26}, soft:{n:6,a:0.40}};
function stampCharcoal(ctx,x,y,size,p,col,j,variant){
  ctx.globalCompositeOperation='multiply';
  const grade = CHARCOAL_GRADE[variant] || CHARCOAL_GRADE.vine;
  const n = grade.n;
  const baseA = grade.a * (0.4+p*0.8);
  for(let i=0;i<n;i++){
    const jj=j[i%j.length];
    const r = size*0.45*jj.r;
    ctx.beginPath();
    ctx.fillStyle = col;
    ctx.globalAlpha = baseA*jj.a;
    ctx.ellipse(x+jj.dx*size*0.5, y+jj.dy*size*0.5, r, r*0.8, jj.rot, 0, Math.PI*2);
    ctx.fill();
  }
  ctx.globalAlpha=1;
}
const GRAPHITE_GRADE = {hb:0.16, '2b':0.21, '4b':0.27, '6b':0.34, '7b':0.42, '8b':0.5, soft:0.34};
function stampGraphite(ctx,x,y,size,p,col,j,variant){
  ctx.globalCompositeOperation='multiply';
  const base = GRAPHITE_GRADE[variant] !== undefined ? GRAPHITE_GRADE[variant] : GRAPHITE_GRADE.hb;
  const grad = ctx.createRadialGradient(x,y,0,x,y,size*0.5);
  const a = base*(0.3+p*0.9);
  grad.addColorStop(0, hexToRgba(col,a));
  grad.addColorStop(1, hexToRgba(col,0));
  ctx.fillStyle=grad;
  ctx.beginPath(); ctx.arc(x,y,size*0.5,0,Math.PI*2); ctx.fill();
  // accent grain -- softer/darker grades get grainier, heavier flecking
  const grainCount = base>0.3 ? 3 : 2;
  for(let i=0;i<grainCount;i++){
    const jj=j[i%j.length];
    ctx.globalAlpha = a*0.6*jj.a;
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(x+jj.dx*size*0.3,y+jj.dy*size*0.3,size*0.08*jj.r,0,Math.PI*2); ctx.fill();
  }
  ctx.globalAlpha=1;
}
function stampInk(ctx,x,y,size,p,col,j,variant){
  ctx.globalCompositeOperation='source-over';
  const jj = j[0];
  const w = variant==='brush' ? size*0.6 : size*0.28;
  const r = Math.max(1, w*(0.5+p*0.7)*(0.85+jj.r*0.3));
  // a hair of wobble so the line doesn't read as a mechanically perfect
  // arc repeated down the stroke -- real ink has some hand tremor to it
  const wob = variant==='brush' ? size*0.04 : size*0.015;
  const dx = x + jj.dx*wob, dy = y + jj.dy*wob;
  ctx.fillStyle = col;
  ctx.globalAlpha = 0.95;
  ctx.beginPath(); ctx.arc(dx,dy,r,0,Math.PI*2); ctx.fill();
  // wet edge bleed -- real ink pools unevenly, not an identical halo every stamp
  ctx.globalCompositeOperation='multiply';
  ctx.globalAlpha = 0.08 + jj.a*0.09;
  ctx.beginPath(); ctx.arc(dx,dy,r*(1.4+jj.r*0.5),0,Math.PI*2); ctx.fill();
  ctx.globalAlpha=1;
}
function stampMarker(ctx,x,y,size,p,col,j,variant){
  ctx.globalCompositeOperation='multiply';
  const jj = j[0];
  const w = (variant==='chisel' ? size*0.7 : size*0.5) * (0.88+jj.r*0.24);
  ctx.fillStyle = col;
  // alcohol markers pool and overlap unevenly rather than laying down the
  // exact same density every stamp -- jitter the alpha per stamp for that
  const baseA = 0.4 + jj.a*0.22;
  if(variant==='chisel'){
    ctx.globalAlpha = baseA;
    ctx.save(); ctx.translate(x,y); ctx.rotate(0.5 + (jj.rot-0.5)*0.35);
    ctx.fillRect(-w*0.5,-size*0.12,w,size*0.24);
    ctx.restore();
  } else {
    // a hair of position wobble plus a soft low-alpha bleed ring breaks up
    // the "beads on a string" look of identical stamped circles
    const wob = size*0.05;
    ctx.globalAlpha = baseA;
    ctx.beginPath(); ctx.arc(x+jj.dx*wob,y+jj.dy*wob,w*0.5,0,Math.PI*2); ctx.fill();
    ctx.globalAlpha = 0.06 + jj.a*0.05;
    ctx.beginPath(); ctx.arc(x,y,w*0.75,0,Math.PI*2); ctx.fill();
  }
  ctx.globalAlpha=1;
}
function stampPastel(ctx,x,y,size,p,col,j,variant){
  ctx.globalCompositeOperation='source-over';
  const n = variant==='soft' ? 5 : 3;
  for(let i=0;i<n;i++){
    const jj=j[i%j.length];
    const grad = ctx.createRadialGradient(x+jj.dx*size*0.4,y+jj.dy*size*0.4,0,x,y,size*0.5);
    const a=(variant==='soft'?0.18:0.3)*jj.a*(0.4+p*0.8);
    grad.addColorStop(0, hexToRgba(col,a));
    grad.addColorStop(1, hexToRgba(col,0));
    ctx.fillStyle=grad;
    ctx.beginPath(); ctx.arc(x,y,size*0.5,0,Math.PI*2); ctx.fill();
  }
}
// Palette-knife blade outlines -- normalized (-1..1) polygon points, traced
// off the 5 real blades in the user's reference photo: a small diamond
// point, a wide blunt-tipped trowel, a bigger diamond point, a narrow long
// trowel, and a big wide trowel. Drawn as actual flat-edged polygons (see
// wetMixPolygon) rather than the ellipse every other oil variant stamps,
// since a real knife lays down a flat-edged chip of paint, not a blob.
const KNIFE_BLADES = {
  knife1: [[0,-1],[0.55,-0.1],[0.2,1],[-0.2,1],[-0.55,-0.1]],                 // small diamond point
  knife2: [[-0.6,-1],[0.6,-1],[0.72,0.1],[0.45,1],[-0.45,1],[-0.72,0.1]],     // wide blunt chisel/spade
  knife3: [[0,-1],[0.62,-0.25],[0.3,1],[-0.3,1],[-0.62,-0.25]],               // bigger diamond point
  knife4: [[-0.3,-1],[0.3,-1],[0.4,0.3],[0.18,1],[-0.18,1],[-0.4,0.3]],       // narrow long trowel
  knife5: [[-0.65,-1],[0.65,-1],[0.85,0.15],[0.4,1],[-0.4,1],[-0.85,0.15]],   // large wide trowel
};
const OIL_SHAPE = {
  allaprima: {shape:'round', w:0.5,  ratio:1,    a:0.9,  thick:false},
  impasto:   {shape:'round', w:0.5,  ratio:1,    a:0.9,  thick:true},
  round:     {shape:'round', w:0.3,  ratio:1,    a:0.85, thick:false},
  flat:      {shape:'flat',  w:0.55, ratio:0.4,  a:0.85, thick:false},
  filbert:   {shape:'flat',  w:0.5,  ratio:0.55, a:0.55, thick:false},
  fan:       {shape:'fan',   w:0.5,  ratio:1,    a:0.45, thick:false},
  angle:     {shape:'flat',  w:0.5,  ratio:0.32, a:0.85, thick:false, skew:0.5},
  liner:     {shape:'round', w:0.12, ratio:1,    a:0.95, thick:false},
  knife1:    {shape:'knife', w:0.34, ratio:1,    a:1,    thick:true, poly:KNIFE_BLADES.knife1},
  knife2:    {shape:'knife', w:0.6,  ratio:0.6,  a:1,    thick:true, poly:KNIFE_BLADES.knife2},
  knife3:    {shape:'knife', w:0.48, ratio:0.85, a:1,    thick:true, poly:KNIFE_BLADES.knife3},
  knife4:    {shape:'knife', w:0.5,  ratio:1.3,  a:1,    thick:true, poly:KNIFE_BLADES.knife4},
  knife5:    {shape:'knife', w:0.75, ratio:0.8,  a:1,    thick:true, poly:KNIFE_BLADES.knife5},
};
// Same read/blend/write-back wet-mix approach as wetMixEllipse, but tests
// each pixel against a rotated/scaled polygon instead of an ellipse radius --
// gives the knife shapes their real flat edges and points instead of a blob.
function wetMixPolygon(ctx, cx, cy, scale, rot, poly, colorRgb, alpha){
  if(typeof mixbox === 'undefined'){
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgb('+colorRgb.join(',')+')';
    ctx.save(); ctx.translate(cx,cy); ctx.rotate(rot); ctx.scale(scale,scale);
    ctx.beginPath();
    ctx.moveTo(poly[0][0],poly[0][1]);
    for(let i=1;i<poly.length;i++) ctx.lineTo(poly[i][0],poly[i][1]);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
    return;
  }
  const pad = 2;
  const rr = scale*1.2;
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const sx = Math.max(0, Math.floor(cx-rr-pad)), sy = Math.max(0, Math.floor(cy-rr-pad));
  const ex = Math.min(cw, Math.ceil(cx+rr+pad)), ey = Math.min(ch, Math.ceil(cy+rr+pad));
  const w = ex-sx, h = ey-sy;
  if(w<=0 || h<=0) return;
  const img = ctx.getImageData(sx, sy, w, h);
  const d = img.data;
  const cosR = Math.cos(-rot), sinR = Math.sin(-rot);
  const n = poly.length;
  for(let yy=0; yy<h; yy++){
    for(let xx=0; xx<w; xx++){
      const px = sx+xx - cx, py = sy+yy - cy;
      let lx = (px*cosR - py*sinR)/scale, ly = (px*sinR + py*cosR)/scale;
      // point-in-polygon (ray casting) against the normalized blade outline
      let inside = false;
      for(let i=0,j_=n-1; i<n; j_=i++){
        const xi=poly[i][0], yi=poly[i][1], xj=poly[j_][0], yj=poly[j_][1];
        const hit = ((yi>ly)!==(yj>ly)) && (lx < (xj-xi)*(ly-yi)/(yj-yi)+xi);
        if(hit) inside = !inside;
      }
      if(!inside) continue;
      const t = alpha;
      const i = (yy*w+xx)*4;
      if(d[i+3] < 12){
        d[i]=colorRgb[0]; d[i+1]=colorRgb[1]; d[i+2]=colorRgb[2]; d[i+3]=Math.max(d[i+3], Math.round(t*255));
        continue;
      }
      const mixed = mixbox.lerp([d[i],d[i+1],d[i+2]], colorRgb, t);
      d[i]=mixed[0]; d[i+1]=mixed[1]; d[i+2]=mixed[2]; d[i+3]=255;
    }
  }
  ctx.putImageData(img, sx, sy);
}
function stampOil(ctx,x,y,size,p,col,j,variant){
  ctx.globalCompositeOperation='source-over';
  const g = OIL_SHAPE[variant] || OIL_SHAPE.allaprima;
  const colorRgb = hexToRgbArr(col);
  const rx = size*g.w*(0.6+p*0.6);
  const ry = rx*g.ratio;
  if (g.shape==='fan'){
    const a = g.a*(0.5+p*0.5);
    for(let i=0;i<j.length;i++){
      const jj = j[i];
      wetMixEllipse(ctx, x+jj.dx*rx*0.7, y+jj.dy*rx*0.3, rx*0.22, ry*0.22*jj.r, jj.rot*0.3, colorRgb, a);
    }
  } else if (g.shape==='knife' && g.poly){
    // a flat-edged blade chip, not a blob -- size/pressure jitter kept
    // modest since a real blade doesn't balloon the way a loaded brush does
    const a = g.a*(0.88+j[0].a*0.2);
    const scale = rx*(0.95+j[1].r*0.1);
    const rot = j[0].rot*0.2;
    wetMixPolygon(ctx, x, y, scale, rot, g.poly, colorRgb, a);
  } else {
    // vary density and footprint per stamp -- real paint doesn't lay down
    // with perfectly uniform coverage and thickness stroke to stroke
    const a = g.a*(0.82+j[0].a*0.3);
    const erx = rx*(0.9+j[1].r*0.2), ery = ry*(0.9+j[1].r*0.2);
    const rot = g.skew ? g.skew : (j[0].rot*0.15);
    // wet-in-wet: mixes with whatever's already on this layer instead of
    // flatly overlaying it, so overlapping colors behave like real pigment
    wetMixEllipse(ctx, x, y, erx, ery, rot, colorRgb, a);
  }
  if(g.thick){
    // highlight ridge to fake paint thickness (heavier for the palette knife),
    // jittered so the ridge doesn't look like a decal stamped at fixed opacity
    ctx.globalAlpha = (g.shape==='knife' ? 0.35 : 0.25) * (0.75+j[2].a*0.45);
    ctx.fillStyle='#ffffff';
    ctx.beginPath(); ctx.ellipse(x-rx*0.22,y-ry*0.26, rx*0.3, ry*0.5, 0,0,Math.PI*2); ctx.fill();
  }
  ctx.globalAlpha=1;
}
function stampEraser(ctx,x,y,size,p,col,j,variant){
  ctx.globalCompositeOperation='destination-out';
  ctx.globalAlpha = Math.min(1, 0.9*(0.3+p*0.7));
  ctx.beginPath(); ctx.arc(x,y,size*0.55,0,Math.PI*2); ctx.fill();
  ctx.globalAlpha=1;
}
function hexToRgba(hex,a){
  const r=parseInt(hex.slice(1,3),16), g=parseInt(hex.slice(3,5),16), b=parseInt(hex.slice(5,7),16);
  return `rgba(${r},${g},${b},${a})`;
}
function hexToRgbArr(hex){
  return [parseInt(hex.slice(1,3),16), parseInt(hex.slice(3,5),16), parseInt(hex.slice(5,7),16)];
}
// Wet-in-wet pigment mixing for oil/painting strokes: instead of alpha-
// compositing the new dab on top of whatever's already on this layer, each
// pixel under the dab is read back, run through Mixbox against the incoming
// pigment, and written back opaque -- the same read/blend/write-back pattern
// stampSurface() already uses for the smudge tool. Where the layer is still
// blank under the dab, there's nothing real to mix with, so that pixel just
// gets the new color laid down at the normal stamp alpha instead.
function wetMixEllipse(ctx, cx, cy, rx, ry, rot, colorRgb, alpha){
  if(typeof mixbox === 'undefined'){
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgb('+colorRgb.join(',')+')';
    ctx.save(); ctx.translate(cx,cy); ctx.rotate(rot);
    ctx.beginPath(); ctx.ellipse(0,0,rx,ry,0,0,Math.PI*2); ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
    return;
  }
  const pad = 2;
  const rr = Math.max(rx,ry);
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const sx = Math.max(0, Math.floor(cx-rr-pad)), sy = Math.max(0, Math.floor(cy-rr-pad));
  const ex = Math.min(cw, Math.ceil(cx+rr+pad)), ey = Math.min(ch, Math.ceil(cy+rr+pad));
  const w = ex-sx, h = ey-sy;
  if(w<=0 || h<=0) return;
  const img = ctx.getImageData(sx, sy, w, h);
  const d = img.data;
  const cosR = Math.cos(-rot), sinR = Math.sin(-rot);
  const edgeStart = 0.68;
  for(let yy=0; yy<h; yy++){
    for(let xx=0; xx<w; xx++){
      const px = sx+xx - cx, py = sy+yy - cy;
      const lx = px*cosR - py*sinR, ly = px*sinR + py*cosR;
      const dist = Math.sqrt((lx/rx)*(lx/rx) + (ly/ry)*(ly/ry));
      if(dist > 1) continue;
      const falloff = dist<=edgeStart ? 1 : 1-((dist-edgeStart)/(1-edgeStart));
      const t = alpha*falloff;
      if(t<=0.004) continue;
      const i = (yy*w+xx)*4;
      if(d[i+3] < 12){
        d[i]=colorRgb[0]; d[i+1]=colorRgb[1]; d[i+2]=colorRgb[2]; d[i+3]=Math.max(d[i+3], Math.round(t*255));
        continue;
      }
      const mixed = mixbox.lerp([d[i],d[i+1],d[i+2]], colorRgb, t);
      d[i]=mixed[0]; d[i+1]=mixed[1]; d[i+2]=mixed[2]; d[i+3]=255;
    }
  }
  ctx.putImageData(img, sx, sy);
}
// Surface / Smooth Blend -- a real smudge: it samples the paint already on the
// canvas at the previous point and drags a softened copy of it to the new
// point. No pigment is added; drawImage (not putImageData) is used on both
// ends so the clip + partial alpha actually blend it into what's there.
function stampSurface(ctx, x, y, size, prevX, prevY, strength){
  const r = Math.max(2, size/2);
  const d = Math.round(r*2);
  const sx = Math.round(prevX-r), sy = Math.round(prevY-r);
  if (sx+d<=0 || sy+d<=0 || sx>=ctx.canvas.width || sy>=ctx.canvas.height) return;
  const tmp = document.createElement('canvas');
  tmp.width = d; tmp.height = d;
  const tctx = tmp.getContext('2d');
  tctx.drawImage(ctx.canvas, sx, sy, d, d, 0, 0, d, d);
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI*2); ctx.clip();
  ctx.globalAlpha = strength;
  ctx.drawImage(tmp, x-r, y-r, d, d);
  ctx.restore();
}
function stampAt(ctx, stroke, pt, idx){
  if (stroke.medium === 'surface'){
    const prev = (idx>0) ? stroke.points[idx-1] : pt;
    // Smooth feathers in lightly per stamp (0.35) so repeated passes build
    // up gradually. Hard drags nearly the whole sampled patch across in one
    // pass (0.85) -- same smudge mechanic, far less softening, so edges
    // carry across firm and solid instead of blurring out.
    const strength = (stroke.variant==='hard') ? 0.85 : 0.35;
    stampSurface(ctx, pt.x, pt.y, stroke.size, prev.x, prev.y, strength*Math.max(0.3,pt.p));
    return;
  }
  const fns={charcoal:stampCharcoal,graphite:stampGraphite,ink:stampInk,marker:stampMarker,pastel:stampPastel,oil:stampOil,eraser:stampEraser};
  fns[stroke.medium](ctx, pt.x, pt.y, stroke.size, pt.p, stroke.color, pt.j, stroke.variant);
}

// ---------- drawing a whole stroke / whole scene ----------
// Runs fn() with ctx clipped to a closed canvas-space polygon (array of
// {x,y}), or runs it unclipped if no usable path is given. Shared by live
// drawing and stroke replay so a mask applies identically to both.
function withClip(ctx, path, fn){
  if (path && path.length >= 3){
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(path[0].x, path[0].y);
    for (let i=1;i<path.length;i++) ctx.lineTo(path[i].x, path[i].y);
    ctx.closePath();
    ctx.clip();
    fn();
    ctx.restore();
  } else {
    fn();
  }
}
function drawStrokePoints(ctx, stroke, fromIdx){
  withClip(ctx, stroke.clipPath, ()=>{
    if (stroke.medium === 'bucketfill'){ drawBucketFillStroke(ctx, stroke); }
    else if (stroke.medium === 'moveselect'){ drawMoveSelectStroke(ctx, stroke); }
    else { for(let i=fromIdx;i<stroke.points.length;i++) stampAt(ctx, stroke, stroke.points[i], i); }
  });
}
const layerScratch = document.createElement('canvas');
layerScratch.width = baseW; layerScratch.height = baseH;
const lsctx = layerScratch.getContext('2d', {willReadFrequently: true});
function drawLayeredStrokes(ctx){
  // Layers stack bottom -> top; within a layer, strokes replay in the order
  // they were painted. Hidden layers (or ones faded to 0) are skipped
  // entirely, but kept in strokes[] so turning them back on/up restores
  // them exactly. Each visible layer is composited through its own fade
  // slider via a scratch canvas, so the per-stamp alpha each medium sets
  // internally can't fight with the layer's own opacity.
  for(const L of layers){
    if(!L.visible || L.opacity<=0) continue;
    lsctx.clearRect(0,0,layerScratch.width,layerScratch.height);
    for(const s of strokes){ if(s.layer===L.id) drawStrokePoints(lsctx, s, 0); }
    ctx.globalAlpha = L.opacity;
    ctx.drawImage(layerScratch, 0, 0);
    ctx.globalAlpha = 1;
  }
}
function fullRedraw(ctx){
  drawPaper(ctx);
  drawReferenceImg(ctx);
  drawAutoPaintOverlayImg(ctx);
  drawLayeredStrokes(ctx);
}
// The reference photo is an on-screen tracing aid (css-positioned <img>, never
// part of the paintable canvas). With NO Auto Paint result, it only bakes into
// an export when "Include in export" is checked, same as before. But once an
// Auto Paint result IS on screen, the photo is the Opacity fader's blend
// target -- on screen it sits directly behind #autoPaintOverlay, so dialing
// the AI result down reveals it. Export has to draw that same backdrop
// unconditionally (ignoring the checkbox, which predates Auto Paint and means
// something different -- "bake the raw photo under my hand-drawn strokes"),
// or the blend has nothing to fade into and exporting below 100% just looks
// like a dimmer painting instead of a real blend. Matches the mini-monitor's
// live-preview compositing, which already does this unconditionally.
function drawReferenceImg(ctx){
  if (!refImg || refImg.style.display === 'none' || !refImg.src || !refImg.naturalWidth) return;
  // "Include in export" used to gate this -- it's now always on (per request:
  // forgetting to check it meant the reference silently dropped out of the
  // export). The Auto Paint case below already baked it in unconditionally;
  // this makes the plain-reference case match it instead of depending on a
  // checkbox someone could forget to tick.
  const iw = refImg.naturalWidth, ih = refImg.naturalHeight;
  // Same cover-fit math as before, plus the artist's own move/scale
  // adjustments (refOffsetX/Y, refScaleAdj -- see their declaration above)
  // on top of it, so the export/trace bake matches what's on screen.
  const scale = Math.max(baseW/iw, baseH/ih) * refScaleAdj;
  const dw = iw*scale, dh = ih*scale;
  const dx = (baseW-dw)/2 + (refOffsetX/100)*baseW, dy = (baseH-dh)/2 + (refOffsetY/100)*baseH;
  const prevAlpha = ctx.globalAlpha;
  ctx.save();
  ctx.beginPath(); ctx.rect(0,0,baseW,baseH); ctx.clip(); // crops to the canvas bounds, matching #stage's overflow:hidden on screen
  ctx.globalAlpha = opacityOf(refImg);
  ctx.drawImage(refImg, dx, dy, dw, dh);
  ctx.restore();
  ctx.globalAlpha = prevAlpha;
}
function redrawLiveStrokes(){
  ctx.clearRect(0,0,cv.width,cv.height);
  drawLayeredStrokes(ctx);
  scheduleAutosave();
}

// ---------- pointer handling ----------
function toCanvasXY(e){
  const rect = cv.getBoundingClientRect();
  return {
    x: (e.clientX-rect.left) * (cv.width/rect.width),
    y: (e.clientY-rect.top) * (cv.height/rect.height)
  };
}
function pressureFor(e, speed){
  if(pressureMode==='full') return 1;
  if(e.pointerType==='pen' && e.pressure>0) return e.pressure;
  const norm = Math.min(1, speed/18);
  return Math.max(0.15, 1-norm);
}
// ---------- Move & Crop tools ----------
let activeTool = 'draw'; // 'draw' | 'move' | 'crop' | 'bucket' | 'rectselect' | 'lasso' | 'refmove'
let panning = false, panStart = null, panScroll = null;
let cropping = false, cropStartPt = null;
let refDragging = false, refDragStart = null, refDragOrigOffset = null;
const toolMove = document.getElementById('toolMove');
const toolCrop = document.getElementById('toolCrop');
const toolCropTile = document.getElementById('toolCropTile');
const toolBucketTile = document.getElementById('toolBucketTile');
const bucketHint = document.getElementById('bucketHint');
const toolRectSelectTile = document.getElementById('toolRectSelectTile');
const rectSelectHint = document.getElementById('rectSelectHint');
const toolLassoTile = document.getElementById('toolLassoTile');
const lassoHint = document.getElementById('lassoHint');
const lassoOverlay = document.getElementById('lassoOverlay');
const cropBox = document.getElementById('cropBox');
function setTool(t){
  activeTool = (activeTool === t) ? 'draw' : t;
  toolMove.classList.toggle('active', activeTool==='move');
  toolCrop.classList.toggle('active', activeTool==='crop');
  if (toolCropTile) toolCropTile.classList.toggle('active', activeTool==='crop');
  if (toolBucketTile) toolBucketTile.classList.toggle('active', activeTool==='bucket');
  if (bucketHint) bucketHint.style.display = (activeTool==='bucket') ? 'block' : 'none';
  if (toolRectSelectTile) toolRectSelectTile.classList.toggle('active', activeTool==='rectselect');
  if (rectSelectHint) rectSelectHint.style.display = (activeTool==='rectselect') ? 'block' : 'none';
  if (toolLassoTile) toolLassoTile.classList.toggle('active', activeTool==='lasso');
  if (lassoHint) lassoHint.style.display = (activeTool==='lasso') ? 'block' : 'none';
  const refAdjustToggleEl = document.getElementById('refAdjustToggle');
  if (refAdjustToggleEl) refAdjustToggleEl.classList.toggle('active', activeTool==='refmove');
  wrap.style.cursor = activeTool==='move' ? 'grab'
    : activeTool==='refmove' ? 'move'
    : (activeTool==='crop' || activeTool==='bucket' || activeTool==='rectselect' || activeTool==='lasso') ? 'crosshair'
    : 'default';
  cropBox.style.display = 'none';
  if (activeTool !== 'rectselect' && activeTool !== 'lasso') clearSelection();
  if (lassoOverlay){ lassoOverlay.style.display = 'none'; const lctx = lassoOverlay.getContext('2d'); if (lctx) lctx.clearRect(0,0,lassoOverlay.width,lassoOverlay.height); }
}
toolMove.addEventListener('click', ()=> setTool('move'));
toolCrop.addEventListener('click', ()=> setTool('crop'));
if (toolCropTile) toolCropTile.addEventListener('click', ()=> setTool('crop'));
if (toolBucketTile) toolBucketTile.addEventListener('click', ()=> setTool('bucket'));
if (toolRectSelectTile) toolRectSelectTile.addEventListener('click', ()=> setTool('rectselect'));
if (toolLassoTile) toolLassoTile.addEventListener('click', ()=> setTool('lasso'));

// ---------- Bucket fill ----------
// Flood-fills a contiguous region on the ACTIVE layer only, matched against
// that layer's own current pixels (not other layers, paper, or photo), then
// stored as its own stroke entry so it replays, undoes, and exports exactly
// like every other mark -- see drawStrokePoints' 'bucketfill' branch below.
function performBucketFill(e){
  const {x, y} = toCanvasXY(e);
  const sx = Math.round(x), sy = Math.round(y);
  if (sx<0 || sy<0 || sx>=baseW || sy>=baseH) return;

  lsctx.clearRect(0,0,layerScratch.width,layerScratch.height);
  for(const s of strokes){ if(s.layer===activeLayerId) drawStrokePoints(lsctx, s, 0); }
  const imgData = lsctx.getImageData(0,0,baseW,baseH);
  const data = imgData.data;

  const idx0 = (sy*baseW+sx)*4;
  const seedR=data[idx0], seedG=data[idx0+1], seedB=data[idx0+2], seedA=data[idx0+3];
  const TOL = 32;
  const tol2 = TOL*TOL*4;
  function matches(i){
    const dr=data[i]-seedR, dg=data[i+1]-seedG, db=data[i+2]-seedB, da=data[i+3]-seedA;
    return (dr*dr+dg*dg+db*db+da*da) <= tol2;
  }

  const visited = new Uint8Array(baseW*baseH);
  const stack = [[sx,sy]];
  visited[sy*baseW+sx] = 1;
  let minX=sx, minY=sy, maxX=sx, maxY=sy;
  while(stack.length){
    const [cx,cy] = stack.pop();
    if (cx<minX) minX=cx; if (cx>maxX) maxX=cx;
    if (cy<minY) minY=cy; if (cy>maxY) maxY=cy;
    const neighbors = [[cx+1,cy],[cx-1,cy],[cx,cy+1],[cx,cy-1]];
    for (const [nx,ny] of neighbors){
      if (nx<0||ny<0||nx>=baseW||ny>=baseH) continue;
      const vIdx = ny*baseW+nx;
      if (visited[vIdx]) continue;
      const i = vIdx*4;
      if (!matches(i)) continue;
      visited[vIdx] = 1;
      stack.push([nx,ny]);
    }
  }

  const w = maxX-minX+1, h = maxY-minY+1;
  const fillCv = document.createElement('canvas'); fillCv.width=w; fillCv.height=h;
  const fctx = fillCv.getContext('2d');
  const fillImg = fctx.createImageData(w,h);
  const [fr,fg,fb] = hexToRgbArr(color);
  for (let yy=0; yy<h; yy++){
    for (let xx=0; xx<w; xx++){
      const gy = minY+yy, gx = minX+xx;
      if (visited[gy*baseW+gx]){
        const fi = (yy*w+xx)*4;
        fillImg.data[fi]=fr; fillImg.data[fi+1]=fg; fillImg.data[fi+2]=fb; fillImg.data[fi+3]=255;
      }
    }
  }
  fctx.putImageData(fillImg, 0, 0);

  strokes.push({ medium:'bucketfill', layer: activeLayerId, color, bx:minX, by:minY, clipPath: maskPath, dataUrl: fillCv.toDataURL('image/png') });
  redrawLiveStrokes();
}
function drawBucketFillStroke(ctx, stroke){
  if (!stroke._img){
    const img = new Image();
    img.onload = ()=>{ stroke._imgReady = true; redrawLiveStrokes(); };
    img.src = stroke.dataUrl;
    stroke._img = img;
    return;
  }
  if (!stroke._imgReady) return;
  ctx.drawImage(stroke._img, stroke.bx, stroke.by);
}

// ---------- Rectangular Select & Move ----------
// Two-step interaction: drag out a rectangle to select it (snapshotting the
// active layer's pixels under it), then drag again *inside* that selection to
// move those pixels. The move is stored as a single 'moveselect' stroke that
// both punches a transparent hole at the original spot and pastes the cut
// pixels at the new offset, replayed in order with everything else -- so one
// undo removes the whole move, same as any other stroke.
let selecting = false, selectStartPt = null;
let selection = null; // {x,y,w,h} in canvas space, once a selection is committed
let selDragging = false, selDragStartScreen = null, selDragCurDx = 0, selDragCurDy = 0;
let selCutDataUrl = null;
const selectBox = document.getElementById('selectBox');
const selGhost = document.getElementById('selGhost');

// ---------- Lasso Select & Move ----------
// Same two-step select-then-move interaction as rect-select, but the
// selection shape is a free-form polygon traced during the drag instead of
// an axis-aligned rectangle. The live outline draws on its own overlay
// canvas (lassoOverlay) since a dashed-border <div> can't follow a
// free-form path; finalizeLassoSelection() (below) hands off to the same
// selection/move machinery rect-select uses once the drag ends.
let lassoing = false, lassoPoints = null;
function sizeLassoOverlay(){
  if (!lassoOverlay) return;
  const r = stage.getBoundingClientRect();
  lassoOverlay.width = r.width; lassoOverlay.height = r.height;
}
function drawLassoPath(screenPts){
  if (!lassoOverlay) return;
  const lctx = lassoOverlay.getContext('2d');
  lctx.clearRect(0,0,lassoOverlay.width,lassoOverlay.height);
  if (screenPts.length < 2) return;
  lctx.strokeStyle = '#5cb3ff';
  lctx.lineWidth = 2;
  lctx.setLineDash([6,4]);
  lctx.beginPath();
  lctx.moveTo(screenPts[0].x, screenPts[0].y);
  for (let i=1;i<screenPts.length;i++) lctx.lineTo(screenPts[i].x, screenPts[i].y);
  lctx.stroke();
}

// ---------- Mask ----------
// A mask is a locked-in selection polygon that confines subsequent painting
// (brush strokes, bucket fill) to its interior, like tape over the rest of
// the canvas. Each stroke made while the mask is active carries a copy of
// this polygon as its own clipPath (see withClip above), so it stays clipped
// forever on replay even after the mask is later cleared -- only NEW strokes
// are affected by turning the mask off.
let maskPath = null;
const maskToggleBtn = document.getElementById('maskToggleBtn');
const maskClearBtn = document.getElementById('maskClearBtn');
const maskHint = document.getElementById('maskHint');
function updateMaskButtons(){
  if (maskToggleBtn) maskToggleBtn.disabled = !selection;
  if (maskClearBtn) maskClearBtn.disabled = !maskPath;
  if (maskHint) maskHint.style.display = maskPath ? 'block' : 'none';
}
if (maskToggleBtn) maskToggleBtn.addEventListener('click', ()=>{
  if (!selection) return;
  maskPath = selection.path.map(p=>({x:p.x, y:p.y}));
  clearSelection();
});
if (maskClearBtn) maskClearBtn.addEventListener('click', ()=>{
  maskPath = null;
  updateMaskButtons();
});

function clearSelection(){
  selection = null;
  selCutDataUrl = null;
  if (selectBox){ selectBox.style.display = 'none'; selectBox.classList.remove('committed'); }
  if (selGhost) selGhost.style.display = 'none';
  updateMaskButtons();
}
function finalizeSelection(sx, sy, sw, sh){
  const x = Math.max(0, Math.round(sx)), y = Math.max(0, Math.round(sy));
  const w = Math.min(baseW - x, Math.round(sw)), h = Math.min(baseH - y, Math.round(sh));
  if (w < 4 || h < 4){ clearSelection(); return; }
  lsctx.clearRect(0,0,layerScratch.width,layerScratch.height);
  for(const s of strokes){ if(s.layer===activeLayerId) drawStrokePoints(lsctx, s, 0); }
  const cutCv = document.createElement('canvas'); cutCv.width=w; cutCv.height=h;
  cutCv.getContext('2d').drawImage(layerScratch, x, y, w, h, 0, 0, w, h);
  selection = {x, y, w, h, path:[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}]};
  selCutDataUrl = cutCv.toDataURL('image/png');
  selectBox.classList.add('committed');
  updateMaskButtons();
}
// Same as finalizeSelection but for a free-form polygon (lasso) instead of an
// axis-aligned rect -- the cut canvas is clipped to the polygon so pixels
// outside it stay transparent, and the polygon itself becomes both the
// selection's hole-punch shape (on move) and its eventual mask shape.
function finalizeLassoSelection(points){
  if (!points || points.length < 3) { clearSelection(); return; }
  let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
  for (const p of points){ if(p.x<minX)minX=p.x; if(p.x>maxX)maxX=p.x; if(p.y<minY)minY=p.y; if(p.y>maxY)maxY=p.y; }
  const x = Math.max(0, Math.round(minX)), y = Math.max(0, Math.round(minY));
  const w = Math.min(baseW - x, Math.round(maxX-minX)), h = Math.min(baseH - y, Math.round(maxY-minY));
  if (w < 4 || h < 4){ clearSelection(); return; }
  lsctx.clearRect(0,0,layerScratch.width,layerScratch.height);
  for(const s of strokes){ if(s.layer===activeLayerId) drawStrokePoints(lsctx, s, 0); }
  const cutCv = document.createElement('canvas'); cutCv.width=w; cutCv.height=h;
  const cctx = cutCv.getContext('2d');
  cctx.save();
  cctx.beginPath();
  cctx.moveTo(points[0].x-x, points[0].y-y);
  for (let i=1;i<points.length;i++) cctx.lineTo(points[i].x-x, points[i].y-y);
  cctx.closePath();
  cctx.clip();
  cctx.drawImage(layerScratch, x, y, w, h, 0, 0, w, h);
  cctx.restore();
  selection = {x, y, w, h, path: points.map(p=>({x:p.x, y:p.y}))};
  selCutDataUrl = cutCv.toDataURL('image/png');
  showSelectionBoxFromCanvasRect(x, y, w, h);
  selectBox.classList.add('committed');
  updateMaskButtons();
}
// Positions the (screen-space) selectBox div to match a canvas-space rect --
// used after a lasso finalizes, since its live drag preview was drawn on the
// separate lassoOverlay canvas rather than selectBox itself.
function showSelectionBoxFromCanvasRect(x, y, w, h){
  const rect = cv.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const scaleX = rect.width/cv.width, scaleY = rect.height/cv.height;
  const left = (rect.left - stageRect.left) + x*scaleX;
  const top = (rect.top - stageRect.top) + y*scaleY;
  selectBox.style.left = left+'px';
  selectBox.style.top = top+'px';
  selectBox.style.width = (w*scaleX)+'px';
  selectBox.style.height = (h*scaleY)+'px';
  selectBox.style.display = 'block';
}
function drawMoveSelectStroke(ctx, stroke){
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  if (stroke.path && stroke.path.length >= 3){
    ctx.beginPath();
    ctx.moveTo(stroke.path[0].x, stroke.path[0].y);
    for (let i=1;i<stroke.path.length;i++) ctx.lineTo(stroke.path[i].x, stroke.path[i].y);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillRect(stroke.bx, stroke.by, stroke.w, stroke.h);
  }
  ctx.restore();
  if (!stroke._img){
    const img = new Image();
    img.onload = ()=>{ stroke._imgReady = true; redrawLiveStrokes(); };
    img.src = stroke.dataUrl;
    stroke._img = img;
    return;
  }
  if (!stroke._imgReady) return;
  ctx.drawImage(stroke._img, stroke.bx+stroke.dx, stroke.by+stroke.dy);
}

cv.addEventListener('pointerdown', e=>{
  if(activeTool==='move'){
    panning = true; panStart = {x:e.clientX,y:e.clientY};
    panScroll = {l:wrap.scrollLeft,t:wrap.scrollTop};
    wrap.style.cursor = 'grabbing';
    return;
  }
  if(activeTool==='refmove'){
    cv.setPointerCapture(e.pointerId);
    refDragging = true;
    refDragStart = {x:e.clientX, y:e.clientY};
    refDragOrigOffset = {x:refOffsetX, y:refOffsetY};
    return;
  }
  if(activeTool==='crop'){
    cv.setPointerCapture(e.pointerId);
    cropping = true;
    const rect = stage.getBoundingClientRect();
    cropStartPt = {x:e.clientX-rect.left, y:e.clientY-rect.top};
    cropBox.style.left = cropStartPt.x+'px'; cropBox.style.top = cropStartPt.y+'px';
    cropBox.style.width = '0px'; cropBox.style.height = '0px';
    cropBox.style.display = 'block';
    return;
  }
  if(activeTool==='bucket'){
    performBucketFill(e);
    return;
  }
  if(activeTool==='rectselect' || activeTool==='lasso'){
    if (selection && selectBox.style.display !== 'none'){
      const br = selectBox.getBoundingClientRect();
      if (e.clientX>=br.left && e.clientX<=br.right && e.clientY>=br.top && e.clientY<=br.bottom){
        cv.setPointerCapture(e.pointerId);
        selDragging = true;
        selDragStartScreen = {x:e.clientX, y:e.clientY};
        selDragCurDx = 0; selDragCurDy = 0;
        selGhost.src = selCutDataUrl;
        selGhost.style.left = selectBox.style.left;
        selGhost.style.top = selectBox.style.top;
        selGhost.style.width = selectBox.style.width;
        selGhost.style.height = selectBox.style.height;
        selGhost.style.display = 'block';
        return;
      }
    }
    cv.setPointerCapture(e.pointerId);
    clearSelection();
    if (activeTool==='rectselect'){
      selecting = true;
      const rect = stage.getBoundingClientRect();
      selectStartPt = {x:e.clientX-rect.left, y:e.clientY-rect.top};
      selectBox.style.left = selectStartPt.x+'px'; selectBox.style.top = selectStartPt.y+'px';
      selectBox.style.width = '0px'; selectBox.style.height = '0px';
      selectBox.style.display = 'block';
    } else {
      lassoing = true;
      sizeLassoOverlay();
      const rect = stage.getBoundingClientRect();
      lassoPoints = [{x:e.clientX-rect.left, y:e.clientY-rect.top}];
      lassoOverlay.style.display = 'block';
      drawLassoPath(lassoPoints);
    }
    return;
  }
  cv.setPointerCapture(e.pointerId);
  const {x,y} = toCanvasXY(e);
  const p = pressureFor(e,0);
  current = {medium, variant, color, size:brushSize, layer:activeLayerId, clipPath: maskPath, points:[{x,y,p,j:makeJitter(6)}]};
  withClip(ctx, current.clipPath, ()=> stampAt(ctx, current, current.points[0], 0));
  lastPt = {x,y,t:performance.now()};
});
cv.addEventListener('pointermove', e=>{
  if(panning){
    wrap.scrollLeft = panScroll.l - (e.clientX-panStart.x);
    wrap.scrollTop = panScroll.t - (e.clientY-panStart.y);
    return;
  }
  if(refDragging){
    const rect = stage.getBoundingClientRect();
    refOffsetX = refDragOrigOffset.x + (e.clientX-refDragStart.x)/rect.width*100;
    refOffsetY = refDragOrigOffset.y + (e.clientY-refDragStart.y)/rect.height*100;
    applyRefTransform();
    return;
  }
  if(cropping){
    const rect = stage.getBoundingClientRect();
    const curX = e.clientX-rect.left, curY = e.clientY-rect.top;
    const x = Math.min(cropStartPt.x, curX), y = Math.min(cropStartPt.y, curY);
    const w = Math.abs(curX-cropStartPt.x), h = Math.abs(curY-cropStartPt.y);
    cropBox.style.left=x+'px'; cropBox.style.top=y+'px'; cropBox.style.width=w+'px'; cropBox.style.height=h+'px';
    return;
  }
  if(selecting){
    const rect = stage.getBoundingClientRect();
    const curX = e.clientX-rect.left, curY = e.clientY-rect.top;
    const x = Math.min(selectStartPt.x, curX), y = Math.min(selectStartPt.y, curY);
    const w = Math.abs(curX-selectStartPt.x), h = Math.abs(curY-selectStartPt.y);
    selectBox.style.left=x+'px'; selectBox.style.top=y+'px'; selectBox.style.width=w+'px'; selectBox.style.height=h+'px';
    return;
  }
  if(selDragging){
    selDragCurDx = e.clientX - selDragStartScreen.x;
    selDragCurDy = e.clientY - selDragStartScreen.y;
    const baseLeft = parseFloat(selectBox.style.left), baseTop = parseFloat(selectBox.style.top);
    selGhost.style.left = (baseLeft + selDragCurDx) + 'px';
    selGhost.style.top = (baseTop + selDragCurDy) + 'px';
    return;
  }
  if(lassoing){
    const rect = stage.getBoundingClientRect();
    lassoPoints.push({x:e.clientX-rect.left, y:e.clientY-rect.top});
    drawLassoPath(lassoPoints);
    return;
  }
  if(!current) return;
  const {x,y} = toCanvasXY(e);
  const now = performance.now();
  const dist = Math.hypot(x-lastPt.x, y-lastPt.y);
  const dt = Math.max(1, now-lastPt.t);
  const speed = dist/dt*16;
  const spacing = Math.max(2, current.size*0.22);
  const steps = Math.max(1, Math.floor(dist/spacing));
  withClip(ctx, current.clipPath, ()=>{
    for(let i=1;i<=steps;i++){
      const t=i/steps;
      const px=lastPt.x+(x-lastPt.x)*t, py=lastPt.y+(y-lastPt.y)*t;
      const p = pressureFor(e,speed);
      const pt = {x:px,y:py,p,j:makeJitter(6)};
      current.points.push(pt);
      stampAt(ctx, current, pt, current.points.length-1);
    }
  });
  lastPt = {x,y,t:now};
});
function showCropExport(sx,sy,sw,sh){
  const off = document.createElement('canvas'); off.width=Math.round(sw); off.height=Math.round(sh);
  const octx = off.getContext('2d', {willReadFrequently: true});
  octx.translate(-sx,-sy);
  octx.filter = adjustFilterString();
  fullRedraw(octx);
  applyLightingPostProcess(off);
  let dataUrl;
  try {
    dataUrl = off.toDataURL('image/png');
  } catch (err) {
    console.error('crop export failed', err);
    alert('Export failed -- the canvas could not be read (often caused by an externally-loaded image). Try again, or reload the Auto Paint result before exporting.');
    return;
  }
  document.getElementById('exportImg').src = dataUrl;
  document.getElementById('exportMeta').textContent = `Crop — ${Math.round(sw)}×${Math.round(sh)}px`;
  document.getElementById('exportOverlay').style.display='flex';
  window._lastExportCanvas = off;
}
function endStroke(){
  if(panning){ panning=false; wrap.style.cursor='grab'; return; }
  if(refDragging){ refDragging=false; refDragStart=null; refDragOrigOffset=null; scheduleAutosave(); return; }
  if(cropping){
    cropping = false;
    const rect = stage.getBoundingClientRect();
    const scaleX = cv.width/rect.width, scaleY = cv.height/rect.height;
    const boxRect = cropBox.getBoundingClientRect();
    const sx = (boxRect.left-rect.left)*scaleX, sy=(boxRect.top-rect.top)*scaleY;
    const sw = boxRect.width*scaleX, sh = boxRect.height*scaleY;
    cropBox.style.display='none';
    if(sw>8 && sh>8){ showCropExport(sx,sy,sw,sh); }
    return;
  }
  if(selecting){
    selecting = false;
    const rect = cv.getBoundingClientRect();
    const scaleX = cv.width/rect.width, scaleY = cv.height/rect.height;
    const boxRect = selectBox.getBoundingClientRect();
    const sx = (boxRect.left-rect.left)*scaleX, sy=(boxRect.top-rect.top)*scaleY;
    const sw = boxRect.width*scaleX, sh = boxRect.height*scaleY;
    if (sw > 8 && sh > 8){ finalizeSelection(sx, sy, sw, sh); }
    else { clearSelection(); }
    return;
  }
  if(lassoing){
    lassoing = false;
    lassoOverlay.style.display = 'none';
    const lctx = lassoOverlay.getContext('2d');
    if (lctx) lctx.clearRect(0,0,lassoOverlay.width,lassoOverlay.height);
    const cvRect = cv.getBoundingClientRect(), stageRect = stage.getBoundingClientRect();
    const scaleX = cv.width/cvRect.width, scaleY = cv.height/cvRect.height;
    const offX = cvRect.left - stageRect.left, offY = cvRect.top - stageRect.top;
    const canvasPts = lassoPoints.map(p=> ({x:(p.x-offX)*scaleX, y:(p.y-offY)*scaleY}));
    finalizeLassoSelection(canvasPts);
    lassoPoints = null;
    return;
  }
  if(selDragging){
    selDragging = false;
    selGhost.style.display = 'none';
    const rect = cv.getBoundingClientRect();
    const scaleX = cv.width/rect.width, scaleY = cv.height/rect.height;
    const canvasDx = Math.round(selDragCurDx * scaleX), canvasDy = Math.round(selDragCurDy * scaleY);
    if (selection && (Math.abs(canvasDx) > 1 || Math.abs(canvasDy) > 1)){
      strokes.push({ medium:'moveselect', layer: activeLayerId, bx: selection.x, by: selection.y, w: selection.w, h: selection.h, path: selection.path, dx: canvasDx, dy: canvasDy, dataUrl: selCutDataUrl });
      redrawLiveStrokes();
    }
    clearSelection();
    return;
  }
  if(current){ strokes.push(current); current=null; redrawLiveStrokes(); }
}
cv.addEventListener('pointerup', endStroke);
cv.addEventListener('pointerleave', endStroke);

// ---------- UI wiring ----------
document.querySelectorAll('.tile[data-medium]').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('.tile[data-medium]').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    medium = btn.dataset.medium; variant = btn.dataset.variant;
    if(activeTool!=='draw') setTool(activeTool);
    openColorBox();
  });
});
document.querySelector('.tile[data-medium="graphite"][data-variant="hb"]').classList.add('active');

// ---------- Project mode (Paint / Drawing / Mixed Media) ----------
// Filters the Brushes menu down to what's relevant for the kind of work
// someone's doing, via each brush sub-category's data-cat attribute.
// 'mixed' (the default) shows everything, same as before this existed.
// Selector is `.menu-sub[data-cat]` (not `details.menu-sub[data-cat]`) because
// Pigments moved out of the collapsible Brushes menu into the always-visible
// Color panel as a plain <div class="menu-sub" data-cat="paint">, so it still
// needs to hide itself in Drawing mode exactly like the brush sub-menus do.
let projectMode = localStorage.getItem('vq-project-mode') || 'mixed';
function applyProjectMode(){
  document.querySelectorAll('.tile[data-mode]').forEach(b=>
    b.classList.toggle('active', b.dataset.mode === projectMode));
  document.querySelectorAll('.menu-sub[data-cat]').forEach(sub=>{
    const show = projectMode === 'mixed' || sub.dataset.cat === projectMode;
    sub.style.display = show ? '' : 'none';
  });
}
document.querySelectorAll('.tile[data-mode]').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    projectMode = btn.dataset.mode;
    localStorage.setItem('vq-project-mode', projectMode);
    applyProjectMode();
  });
});
applyProjectMode();

const textureBox = document.getElementById('textureBox');
const textureToggle = document.getElementById('textureToggle');
// The seven working surfaces, picked from a dropdown rather than a swatch
// grid. Max export size is capped to 11x14in everywhere (see PRESETS below)
// -- plenty for these supports, and the size that keeps exports well clear
// of the out-of-memory territory the old industrial presets hit.
const SURFACES = [
  {type:'paynesgrey', label:"Payne's Grey (default)"},
  {type:'birch', label:'Wood Panel'},
  {type:'linenrug', label:'Linen'},
  {type:'belgianlinen', label:'Fine Linen'},
  {type:'arches', label:'Watercolor Paper'},
  {type:'bristol', label:'Bristol Smooth Surface'},
  {type:'fabriano', label:'Italian Cold-Press Watercolor Paper'},
  {type:'marble', label:'Marble'},
  {type:'crackle', label:'Crackle Paint'},
  {type:'glass', label:'Glass — Stained Glass Abstract'},
];
const surfaceSel = document.getElementById('surfaceSel');
const surfacePreview = document.getElementById('surfacePreview');
function updateSurfacePreview(){
  const photoUrl = SURFACE_PHOTOS[paperType];
  if (photoUrl) {
    surfacePreview.style.backgroundImage = `url('${photoUrl}')`;
    surfacePreview.style.backgroundColor = 'transparent';
  } else {
    surfacePreview.style.backgroundImage = 'none';
    surfacePreview.style.backgroundColor = paperBase(paperType);
  }
}
SURFACES.forEach(t=>{
  const opt = document.createElement('option');
  opt.value = t.type;
  opt.textContent = t.label;
  if (t.type === paperType) opt.selected = true;
  surfaceSel.appendChild(opt);
});
updateSurfacePreview();
surfaceSel.addEventListener('change', ()=>{
  paperType = surfaceSel.value;
  updateSurfacePreview();
  drawPaper(pctx);
  scheduleAutosave();
});
textureToggle.addEventListener('click', ()=>{
  const open = textureBox.classList.toggle('open');
  textureToggle.classList.toggle('active', open);
});
const colorToggle = document.getElementById('colorToggle');
const colorBox = document.getElementById('colorBox');
colorToggle.classList.toggle('active', colorBox.classList.contains('open'));
colorToggle.addEventListener('click', ()=>{
  const open = colorBox.classList.toggle('open');
  colorToggle.classList.toggle('active', open);
});
function openColorBox(){
  if(!colorBox.classList.contains('open')){
    colorBox.classList.add('open');
    colorToggle.classList.add('active');
  }
}
const menuToggle = document.getElementById('menuToggle');
const menuPanel = document.getElementById('menuPanel');
menuToggle.addEventListener('click', ()=>{
  const open = menuPanel.classList.toggle('open');
  menuToggle.classList.toggle('active', open);
  menuToggle.setAttribute('aria-expanded', String(open));
});

const colorPicker = document.getElementById('colorPicker');
// The one real-pigment name currently selected (if any) -- sent to Auto
// Paint so the model mixes toward an actual paint color instead of a
// generic hue. Cleared whenever the artist picks a raw hex/preset swatch
// instead of a named Mixbox pigment below.
let activePigmentName = null;
colorPicker.addEventListener('input', ()=>{ color = colorPicker.value; activePigmentName = null; scheduleAutosave(); });
const PALETTE = ['#8a3324','#d3d3d3','#c98910','#da70d6','#ffffff']; // Burnt Umber, Light Grey, Yellow Ochre, Orchid, White
const swEl = document.getElementById('swatches');
PALETTE.forEach(c=>{
  const d=document.createElement('div'); d.className='swatch'; d.style.background=c;
  d.addEventListener('click', ()=>{ color=c; colorPicker.value=c; activePigmentName = null;
    document.querySelectorAll('.swatch').forEach(s=>s.classList.remove('active')); d.classList.add('active'); });
  swEl.appendChild(d);
});

// ---------- saved colors ("store color paints") ----------
// A small personal palette, separate from the fixed PALETTE above and from
// the Mixbox pigment library below -- a place to bank an exact mixed color
// (including one dialed in via the pigment/grayscale mixer) and get back to
// it later without re-mixing. Global to the artist, not per-project -- a
// palette you've built up is useful on every piece, so switching projects
// (see Projects, further down) never touches it. Has its own storage key
// rather than riding along with project autosave.
const SAVED_COLORS_KEY = 'vq-saved-colors-v1';
let savedColors = [];
try{
  const raw = localStorage.getItem(SAVED_COLORS_KEY);
  if (raw) { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) savedColors = parsed; }
}catch(e){ /* best-effort */ }
function persistSavedColors(){
  try{ localStorage.setItem(SAVED_COLORS_KEY, JSON.stringify(savedColors)); }catch(e){ /* best-effort */ }
}
const savedColorsRow = document.getElementById('savedColorsRow');
function renderSavedColors(){
  savedColorsRow.innerHTML = '';
  savedColors.forEach((c, i)=>{
    const wrap = document.createElement('div'); wrap.className = 'saved-color-swatch';
    const d = document.createElement('div'); d.className = 'swatch'; d.style.background = c;
    d.title = c;
    d.addEventListener('click', ()=>{ color = c; colorPicker.value = c; activePigmentName = null;
      document.querySelectorAll('.swatch, .pigment-swatch').forEach(s=>s.classList.remove('active'));
      d.classList.add('active'); });
    const rm = document.createElement('button'); rm.className = 'saved-color-remove'; rm.type = 'button';
    rm.title = 'Remove from saved colors'; rm.textContent = '×';
    rm.addEventListener('click', (e)=>{ e.stopPropagation(); savedColors.splice(i, 1); renderSavedColors(); persistSavedColors(); });
    wrap.appendChild(d); wrap.appendChild(rm);
    savedColorsRow.appendChild(wrap);
  });
}
document.getElementById('saveColorBtn').addEventListener('click', ()=>{
  const hex = colorPicker.value;
  if (!savedColors.includes(hex)) { savedColors.push(hex); renderSavedColors(); persistSavedColors(); }
});
renderSavedColors();

// ---------- pigments (real paint names, Kubelka-Munk mixing via Mixbox) ----------
// Mixbox (window.mixbox, loaded as /vendor/mixbox.js) models how actual pigments
// absorb and scatter light, so e.g. a blue and a yellow mix toward green the way
// real paint does, instead of the muddy flat average naive RGB blending gives.
// These are Mixbox's 13 built-in real pigments -- its latent-space mixing is only
// calibrated against these, so picking from this list (rather than an arbitrary
// hex color) is what makes mixing between them behave like real paint.
// Split into warm/cool by traditional color-wheel grouping (red/orange/yellow
// warm; blue/green/violet cool); Sap Green and Burnt Sienna lean warm in a
// traditional split palette, so they're grouped there despite being green/brown.
function rgbToHex(rgb){ return '#'+rgb.map(c=>Math.max(0,Math.min(255,Math.round(c))).toString(16).padStart(2,'0')).join(''); }

const WARM_PIGMENTS = [
  { name: 'Cadmium Yellow',       rgb: [254,236,0] },
  { name: 'Hansa Yellow',         rgb: [252,211,0] },
  { name: 'Cadmium Orange',       rgb: [255,105,0] },
  { name: 'Cadmium Red',          rgb: [255,39,2]  },
  { name: 'Quinacridone Magenta', rgb: [128,2,46]  },
  { name: 'Sap Green',            rgb: [107,148,4] },
  { name: 'Burnt Sienna',         rgb: [123,72,0]  },
];
const COOL_PIGMENTS = [
  { name: 'Cobalt Violet',    rgb: [78,0,66]   },
  { name: 'Ultramarine Blue', rgb: [25,0,89]   },
  { name: 'Cobalt Blue',      rgb: [0,33,133]  },
  { name: 'Phthalo Blue',     rgb: [13,27,68]  },
  { name: 'Phthalo Green',    rgb: [0,60,50]   },
  { name: 'Permanent Green',  rgb: [7,109,22]  },
];
// Real pigment whites/blacks, for the grayscale slider -- mixed via Mixbox too,
// so the slider's gray isn't a flat CSS fade but the way white and black paint
// actually average (real blacks carry a slight warm or cool cast, not neutral).
const TITANIUM_WHITE = [255,255,255];
const MARS_BLACK = [20,17,15];

function selectPigment(hex, btn){
  color = hex; colorPicker.value = hex;
  activePigmentName = btn ? btn.title : null;
  document.querySelectorAll('.pigment-swatch, .swatch').forEach(s=>s.classList.remove('active'));
  if (btn) btn.classList.add('active');
  scheduleAutosave();
}

function buildPigmentRow(containerId, pigments){
  const row = document.getElementById(containerId);
  if (!row) return;
  pigments.forEach(p=>{
    const hex = rgbToHex(p.rgb);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pigment-swatch';
    btn.style.background = hex;
    btn.title = p.name;
    btn.setAttribute('aria-label', p.name);
    btn.addEventListener('click', ()=> selectPigment(hex, btn));
    row.appendChild(btn);
  });
}
buildPigmentRow('pigmentWarmRow', WARM_PIGMENTS);
buildPigmentRow('pigmentCoolRow', COOL_PIGMENTS);

const grayscaleSlider = document.getElementById('grayscaleSlider');
if (grayscaleSlider) {
  // Paint the track as a real scale -- sampled from the same Mixbox white/
  // black pigment mix the slider actually produces, in hard-edged segments
  // like a printed paint-value chart, not a smooth generic CSS fade.
  (function paintGrayscaleTrack(){
    const STEPS = 10;
    const stops = [];
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      const mixed = (typeof mixbox !== 'undefined')
        ? mixbox.lerp(TITANIUM_WHITE, MARS_BLACK, t)
        : TITANIUM_WHITE.map((c,idx)=> Math.round(c*(1-t) + MARS_BLACK[idx]*t));
      stops.push(rgbToHex(mixed));
    }
    const segWidth = 100 / STEPS;
    const parts = [];
    for (let i = 0; i < STEPS; i++) {
      const from = (i * segWidth).toFixed(2), to = ((i+1) * segWidth).toFixed(2);
      parts.push(`${stops[i]} ${from}%`, `${stops[i]} ${to}%`);
    }
    grayscaleSlider.style.backgroundImage = `linear-gradient(to right, ${parts.join(', ')})`;
  })();
  grayscaleSlider.addEventListener('input', ()=>{
    const t = Number(grayscaleSlider.value) / 100;
    const mixed = (typeof mixbox !== 'undefined')
      ? mixbox.lerp(TITANIUM_WHITE, MARS_BLACK, t)
      : TITANIUM_WHITE.map((c,i)=> Math.round(c*(1-t) + MARS_BLACK[i]*t));
    const hex = rgbToHex(mixed);
    color = hex; colorPicker.value = hex; activePigmentName = null;
    document.querySelectorAll('.pigment-swatch, .swatch').forEach(s=>s.classList.remove('active'));
  });
}

document.querySelectorAll('.val-circle, .val-tile').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    const c = btn.dataset.color;
    color = c; colorPicker.value = c; activePigmentName = null;
    document.querySelectorAll('.swatch,.val-circle').forEach(s=>s.classList.remove('active'));
    document.querySelectorAll(`.val-circle[data-color="${c}"]`).forEach(s=>s.classList.add('active'));
  });
});

const sizeSlider = document.getElementById('sizeSlider');
const sizeVal = document.getElementById('sizeVal');
sizeSlider.addEventListener('input', ()=>{ brushSize=Number(sizeSlider.value); sizeVal.textContent=brushSize; scheduleAutosave(); });

document.getElementById('pressureMode').addEventListener('change', e=> pressureMode = e.target.value);

document.getElementById('rightToggle').addEventListener('click', ()=>{
  document.getElementById('rightAside').classList.toggle('collapsed');
  applyZoom();
});
document.getElementById('undoBtn').addEventListener('click', ()=>{ strokes.pop(); redrawLiveStrokes(); });
// Was silently scoped to only the active layer (`strokes.filter(s=>s.layer!==activeLayerId)`)
// with nothing in the UI saying "Clear" meant anything but "clear the canvas" --
// Undo right next to it has always acted on every layer, so Clear did too,
// inconsistently. Strokes on any other layer survived a click (and so came
// right back after a refresh, since they were never actually gone -- autosave
// was accurately persisting them). Matches Undo's scope now: everything.
// The settings-panel "Clear Canvas" button was the only way to wipe strokes,
// and it's inside a collapsed-by-default aside that can also be scrolled --
// easy to never find, which is exactly what kept happening (ghost strokes
// from an earlier session read as "baked into the code somewhere" when they
// were really just sitting in localStorage, with no visible way to clear
// them). Added a second, always-visible "Clear Canvas" button on the main
// toolbar next to "Clear Reference" -- same action, no hunting required.
// Confirming before wiping now that it's one click away on the main toolbar
// rather than buried: Undo only pops one stroke, so this is the one action
// here with no way back.
function clearCanvas(){
  if (strokes.length && !window.confirm('Clear the entire canvas? This erases every stroke on every layer and cannot be undone.')) return;
  strokes = [];
  redrawLiveStrokes();
}
document.getElementById('clearBtn').addEventListener('click', clearCanvas);
document.getElementById('clearCanvasBtn').addEventListener('click', clearCanvas);

// ---------- Layers: what you paint on. Export always flattens all of them. ----------
const layersList = document.getElementById('layersList');
const addLayerBtn = document.getElementById('addLayerBtn');
function renderLayersPanel(){
  layersList.innerHTML = '';
  // Show topmost layer first in the list, like a standard layers panel --
  // layers[] itself stays bottom-to-top for correct paint-stacking order.
  for(let i=layers.length-1;i>=0;i--){
    const L = layers[i];
    const row = document.createElement('div');
    row.className = 'layer-row' + (L.id===activeLayerId ? ' active' : '');
    const name = document.createElement('span');
    name.className = 'lname';
    name.textContent = L.name;
    row.appendChild(name);
    const muteBtn = document.createElement('button');
    muteBtn.className = 'btn eyeBtn' + (L.visible ? '' : ' off');
    muteBtn.textContent = L.visible ? 'Mute' : 'Muted';
    muteBtn.title = L.visible ? 'Mute (mask out) this layer' : 'Unmute this layer';
    muteBtn.addEventListener('click', ev=>{
      ev.stopPropagation();
      L.visible = !L.visible;
      renderLayersPanel();
      redrawLiveStrokes();
    });
    row.appendChild(muteBtn);
    if(layers.length > 1){
      const delBtn = document.createElement('button');
      delBtn.className = 'btn';
      delBtn.textContent = '✕';
      delBtn.title = 'Delete layer';
      delBtn.addEventListener('click', ev=>{
        ev.stopPropagation();
        strokes = strokes.filter(s=>s.layer!==L.id);
        layers = layers.filter(x=>x.id!==L.id);
        if(activeLayerId===L.id) activeLayerId = layers[layers.length-1].id;
        renderLayersPanel();
        redrawLiveStrokes();
      });
      row.appendChild(delBtn);
    }
    row.addEventListener('click', ()=>{ activeLayerId = L.id; renderLayersPanel(); scheduleAutosave(); });
    layersList.appendChild(row);

    // Fade slider: a live preview of this layer's strength, independent of Mute.
    const fadeWrap = document.createElement('div');
    fadeWrap.style.cssText = 'display:flex;align-items:center;gap:8px;padding:0 4px 8px;margin-top:-4px;';
    const fadeLabel = document.createElement('span');
    fadeLabel.className = 'small';
    fadeLabel.style.cssText = 'margin:0;min-width:34px;';
    fadeLabel.textContent = Math.round(L.opacity*100)+'%';
    const fadeSlider = document.createElement('input');
    fadeSlider.type = 'range'; fadeSlider.min = '0'; fadeSlider.max = '100';
    fadeSlider.value = String(Math.round(L.opacity*100));
    fadeSlider.style.cssText = 'flex:1;margin:0;';
    fadeSlider.title = 'Fade this layer in/out as a preview';
    fadeSlider.addEventListener('click', ev=> ev.stopPropagation());
    fadeSlider.addEventListener('input', ()=>{
      L.opacity = Number(fadeSlider.value)/100;
      fadeLabel.textContent = fadeSlider.value+'%';
      redrawLiveStrokes();
    });
    fadeWrap.appendChild(fadeLabel);
    fadeWrap.appendChild(fadeSlider);
    layersList.appendChild(fadeWrap);

    // Jumps straight to the Adjust panel for quick tonal work on this piece.
    const adjustBtn = document.createElement('button');
    adjustBtn.className = 'btn';
    adjustBtn.style.cssText = 'width:100%;margin:0 0 10px;';
    adjustBtn.textContent = 'Adjust →';
    adjustBtn.title = 'Open the Adjust panel';
    adjustBtn.addEventListener('click', ev=>{
      ev.stopPropagation();
      const d = document.getElementById('adjustDetails');
      d.open = true;
      d.scrollIntoView({behavior:'smooth', block:'nearest'});
    });
    layersList.appendChild(adjustBtn);
  }
}
addLayerBtn.addEventListener('click', ()=>{
  const id = nextLayerId++;
  layers.push({id, name: `Layer ${layers.length+1}`, visible:true, opacity:1});
  activeLayerId = id;
  renderLayersPanel();
  scheduleAutosave();
});
renderLayersPanel();

// ---------- zoom: 100% == actual size, always. Below 100 zooms out, above
// 100 zooms in past actual size -- the canvas-wrap has overflow:auto, so at
// any zoom beyond what fits, the wrap just scrolls. ----------
const zoomSlider = document.getElementById('zoomSlider');
const zoomLabel = document.getElementById('zoomLabel');
function applyZoom(){
  const pct = Number(zoomSlider.value);
  const scale = pct/100;
  stage.style.width = (baseW*scale)+'px';
  stage.style.height = (baseH*scale)+'px';
  zoomLabel.textContent = pct===100 ? 'Actual Size · 100%' : pct+'% of Actual Size';
}
zoomSlider.addEventListener('input', applyZoom);
window.addEventListener('resize', applyZoom);
const toolMagnify = document.getElementById('toolMagnify');
if (toolMagnify){
  toolMagnify.addEventListener('click', ()=>{
    const on = document.body.classList.toggle('text-magnified');
    toolMagnify.classList.toggle('active', on);
  });
}

// ---------- export presets ----------
// Sizes kept to what a browser tab can safely render -- the old industrial
// sign/banner/mural presets (up to 48x96in @300dpi) built canvases of 100M+
// pixels, which was enough on its own to push some machines into system-wide
// out-of-memory territory. 11x14 is the hard ceiling for every surface this
// app offers (panel, linen, watercolor stock, vellum, glass) -- nothing here
// goes bigger, on purpose, so an export can never get near OOM territory
// again regardless of what preset or custom size is picked.
const MAX_IN = 14; // longest edge allowed, inches
const PRESETS = [
  {name:'Web / Screen — 10×13in @100dpi', w:10,h:13,dpi:100},
  {name:'Standard Print — 8×10in @150dpi', w:8,h:10,dpi:150},
  {name:'Large Print — 11×14in @150dpi', w:11,h:14,dpi:150},
  {name:'Custom', w:null,h:null,dpi:null}
];
const presetSel = document.getElementById('presetSel');
PRESETS.forEach((p,i)=>{ const o=document.createElement('option'); o.value=i; o.textContent=p.name; presetSel.appendChild(o); });
const wIn=document.getElementById('wIn'), hIn=document.getElementById('hIn'), dpiIn=document.getElementById('dpiIn');
presetSel.addEventListener('change', ()=>{
  const p = PRESETS[presetSel.value];
  if(p.w!=null){ wIn.value=p.w; hIn.value=p.h; dpiIn.value=p.dpi; }
});

// Shown when Auto Paint hits the testing-phase generation cap enforced
// server-side in /api/generate (see that route's MAX_GENERATIONS_PER_BROWSER).
// This used to just drop the raw error text into the small orange hint line
// under the button, easy to miss and not really explaining what's going on
// or what to do about it -- this is the real, deliberate "you're on a demo,
// here's how to get the real thing" moment, so it gets its own dialog.
function showTestingLimitModal(message){
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;';
  const box = document.createElement('div');
  box.style.cssText = 'background:#1a1a1a;color:#eee;border:1px solid #c5a059;border-radius:8px;padding:20px 24px;max-width:380px;text-align:center;';
  const title = document.createElement('div');
  title.textContent = 'Testing phase — Auto Paint limit reached';
  title.style.cssText = 'font-weight:bold;color:#f2b94e;margin-bottom:10px;';
  const msg = document.createElement('div');
  msg.textContent = message || 'Due to the testing phase, only 5 Auto Paint generations are allowed per browser right now. Sign up now to reserve your standard generation pack when we launch.';
  msg.style.cssText = 'margin-bottom:16px;line-height:1.4;';
  const btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;';
  const signUpBtn = document.createElement('button');
  signUpBtn.type = 'button'; signUpBtn.textContent = 'Sign Up';
  signUpBtn.style.cssText = 'padding:8px 14px;background:#c5a059;color:#1a1a1a;border:none;border-radius:4px;cursor:pointer;font-weight:bold;';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button'; closeBtn.textContent = 'Not Now';
  closeBtn.style.cssText = 'padding:8px 14px;background:transparent;color:#eee;border:1px solid #666;border-radius:4px;cursor:pointer;';
  signUpBtn.addEventListener('click', ()=>{ window.location.href = '/'; });
  closeBtn.addEventListener('click', ()=> overlay.remove());
  btnRow.appendChild(signUpBtn); btnRow.appendChild(closeBtn);
  box.appendChild(title); box.appendChild(msg); box.appendChild(btnRow);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
}
const authBtnEl = document.getElementById('authBtn');
if (authBtnEl) authBtnEl.addEventListener('click', ()=>{ window.location.href = '/'; });

function showSaveBeforeExportPrompt(onDecide){
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;';
  const box = document.createElement('div');
  box.style.cssText = 'background:#1a1a1a;color:#eee;border:1px solid #c5a059;border-radius:8px;padding:20px 24px;max-width:360px;text-align:center;';
  const msg = document.createElement('div');
  msg.textContent = 'Save this project before exporting? Do this if you plan to come back and make changes later.';
  msg.style.cssText = 'margin-bottom:16px;line-height:1.4;';
  box.appendChild(msg);
  const btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;';
  function mkBtn(label, primary){
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label;
    b.style.cssText = primary
      ? 'padding:8px 14px;background:#c5a059;color:#1a1a1a;border:none;border-radius:4px;cursor:pointer;font-weight:bold;'
      : 'padding:8px 14px;background:transparent;color:#eee;border:1px solid #666;border-radius:4px;cursor:pointer;';
    return b;
  }
  const saveAndExportBtn = mkBtn('Save & Export', true);
  const exportOnlyBtn = mkBtn('Export Without Saving', false);
  const cancelBtn = mkBtn('Cancel', false);
  [saveAndExportBtn, exportOnlyBtn, cancelBtn].forEach(b=>btnRow.appendChild(b));
  box.appendChild(btnRow);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  function close(){ overlay.remove(); }
  saveAndExportBtn.addEventListener('click', async ()=>{
    saveAndExportBtn.textContent = 'Saving…'; saveAndExportBtn.disabled = true;
    await saveProject();
    close();
    onDecide(true);
  });
  exportOnlyBtn.addEventListener('click', ()=>{ close(); onDecide(true); });
  cancelBtn.addEventListener('click', ()=>{ close(); onDecide(false); });
}

document.getElementById('exportBtn').addEventListener('click', ()=>{
  showSaveBeforeExportPrompt((proceed)=>{ if (proceed) runExport(); });
});
function runExport(){
  const bleed = document.getElementById('bleedChk').checked ? 0.125 : 0;
  const dpi = Number(dpiIn.value);
  const wInClamped = Math.min(Number(wIn.value), MAX_IN), hInClamped = Math.min(Number(hIn.value), MAX_IN);
  if (wInClamped !== Number(wIn.value)) wIn.value = wInClamped;
  if (hInClamped !== Number(hIn.value)) hIn.value = hInClamped;
  const wInches=wInClamped+bleed*2, hInches=hInClamped+bleed*2;
  const pxW = Math.round(wInches*dpi), pxH = Math.round(hInches*dpi);
  const off = document.createElement('canvas'); off.width=pxW; off.height=pxH;
  const octx = off.getContext('2d', {willReadFrequently: true});
  octx.save();
  octx.scale(pxW/baseW, pxH/baseH);
  octx.filter = adjustFilterString();
  fullRedraw(octx);
  octx.restore();
  applyLightingPostProcess(off);
  if(bleed>0){
    const trimPx = bleed*dpi;
    octx.strokeStyle='#000'; octx.lineWidth=1;
    const len=14;
    [[trimPx,trimPx,1,1],[pxW-trimPx,trimPx,-1,1],[trimPx,pxH-trimPx,1,-1],[pxW-trimPx,pxH-trimPx,-1,-1]].forEach(([x,y,dx,dy])=>{
      octx.beginPath(); octx.moveTo(x,y); octx.lineTo(x+dx*len,y); octx.stroke();
      octx.beginPath(); octx.moveTo(x,y); octx.lineTo(x,y+dy*len); octx.stroke();
    });
  }
  const format = document.getElementById('formatSel').value; // 'png' | 'jpeg'
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  let dataUrl;
  try {
    dataUrl = off.toDataURL(mime, 0.92);
  } catch (err) {
    console.error('export failed', err);
    alert('Export failed -- the canvas could not be read (often caused by an externally-loaded image). Try again, or reload the Auto Paint result before exporting.');
    return;
  }
  document.getElementById('exportImg').src = dataUrl;
  document.getElementById('exportMeta').textContent =
    `${pxW}×${pxH}px · ${dpi} DPI · ${Number(wIn.value)}×${Number(hIn.value)}in · ${format.toUpperCase()}` + (bleed>0?' (+0.125" bleed, crop marks)':'');
  document.getElementById('exportOverlay').style.display='flex';
  window._lastExportCanvas = off;
  window._lastExportFormat = format;
}
document.getElementById('closeExportBtn').addEventListener('click', ()=>{
  document.getElementById('exportOverlay').style.display='none';
});
document.getElementById('downloadImgBtn').addEventListener('click', ()=>{
  const off = window._lastExportCanvas;
  if(!off) return;
  const format = window._lastExportFormat || 'png';
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  off.toBlob(blob=>{
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veridianq-${Date.now()}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 1000);
  }, 'image/png');
});
document.getElementById('copyImgBtn').addEventListener('click', async ()=>{
  try{
    const off = window._lastExportCanvas;
    // Clipboard images must be PNG regardless of the chosen download format --
    // browsers refuse ClipboardItem writes of type image/jpeg.
    off.toBlob(async blob=>{
      try{
        await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
      }catch(err){ /* clipboard write may be refused in this sandbox; image stays visible for manual save */ }
    }, 'image/png');
  }catch(e){}
});

// ---------- reference image (trace-paper) ----------
document.getElementById('refDropdownBtn').addEventListener('click', ()=>{
  document.getElementById('refPanel').classList.toggle('open');
});
document.getElementById('importRefBtn').addEventListener('click', ()=> document.getElementById('refFileInput').click());
// Large phone-camera photos (often 5-15MB) exceed Vercel's serverless
// request-body limit (~4.5MB) when uploaded as-is -- /api/upload then
// gets rejected by the platform before our route code even runs, which
// shows up as no application logs at all and a plain-text "Request
// Entity Too Large" body that breaks res.json(). A reference image
// doesn't need its full camera resolution to be useful for tracing, so
// downscale it once on import and reuse that single smaller copy
// everywhere (display, Auto Paint upload, autosave) instead of the
// original file.
function resizeImageDataUrl(dataUrl, maxDim){
  return new Promise(resolve=>{
    const img = new Image();
    img.onload = ()=>{
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim){ resolve(dataUrl); return; }
      const scale = maxDim / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
      const off = document.createElement('canvas');
      off.width = width; off.height = height;
      off.getContext('2d').drawImage(img, 0, 0, width, height);
      resolve(off.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = ()=> resolve(dataUrl); // fall back to the original rather than block import
    img.src = dataUrl;
  });
}
document.getElementById('refFileInput').addEventListener('change', e=>{
  const file = e.target.files[0]; if(!file) return;
  const reader = new FileReader();
  reader.onload = async ev=>{
    const resizedSrc = await resizeImageDataUrl(ev.target.result, 1600);
    refImg.src = resizedSrc; refImg.style.display='block';
    resetRefTransform(); // a freshly-imported photo starts centered/fit, same as before -- the artist can move/scale it from here
    // A newly imported photo invalidates any previous Auto Paint result (it
    // was painted from a different photo) -- clear the overlay and give
    // Trace back to the artist for tracing the new photo by hand.
    autoPaintOverlay.style.display = 'none'; autoPaintOverlay.src = '';
    const traceChk0 = document.getElementById('traceChk');
    if (traceChk0) traceChk0.disabled = false;
    scheduleAutosave();
    analyzeReferencePalette(resizedSrc);
  };
  reader.readAsDataURL(file);
});
document.getElementById('clearRefBtn').addEventListener('click', ()=>{
  refImg.style.display='none'; refImg.src='';
  resetRefTransform();
  if (activeTool === 'refmove') setTool('refmove'); // toggle back off -- nothing left to move
  autoPaintOverlay.style.display='none'; autoPaintOverlay.src='';
  const traceChk0 = document.getElementById('traceChk');
  if (traceChk0) { traceChk0.checked=false; traceChk0.disabled=false; }
  paperCv.style.opacity=1;
  scheduleAutosave();
  hidePaletteAnalysis();
});

// A platform-level rejection (body too large, gateway timeout, etc.) returns
// plain text or HTML, not JSON -- calling res.json() directly on that throws
// a cryptic "Unexpected token" instead of the actual problem. Read as text
// first and only parse if it looks like JSON, so failures stay readable.
async function safeJson(res){
  const text = await res.text();
  try{ return JSON.parse(text); }
  catch{
    const snippet = text.trim().slice(0, 120) || `HTTP ${res.status}`;
    return { ok: false, error: snippet };
  }
}

// ---------- Reference palette analysis: separate vision call, never touches painting ----------
// Advisory only. Feeds the "Use in Prompt" pigment clause on request; it
// does not gate strength or vividness on /api/generate -- those are
// unconditional on that route now, analyzer connected or not.
const paletteLoading = document.getElementById('paletteLoading');
const paletteAnalysis = document.getElementById('paletteAnalysis');
const paletteTemp = document.getElementById('paletteTemp');
const paletteSwatches = document.getElementById('paletteSwatches');
const paletteSummary = document.getElementById('paletteSummary');
const usePaletteBtn = document.getElementById('usePaletteBtn');
let lastPaletteData = null;

function hidePaletteAnalysis(){
  paletteLoading.style.display = 'none';
  paletteAnalysis.classList.remove('show');
  lastPaletteData = null;
}

function dataUrlToBlob(dataUrl){
  const [header, b64] = dataUrl.split(',');
  const mime = (header.match(/data:(.*?);base64/) || [,'image/jpeg'])[1];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i=0; i<bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function analyzeReferencePalette(dataUrl){
  hidePaletteAnalysis();
  paletteLoading.style.display = 'block';
  try{
    const form = new FormData();
    form.append('file', dataUrlToBlob(dataUrl), 'reference.jpg');
    const upRes = await fetch('/api/upload', { method:'POST', body: form });
    const upData = await safeJson(upRes);
    if(!upRes.ok || !upData.url) throw new Error(upData.error || 'Upload failed.');

    const anRes = await fetch('/api/analyze-palette', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ imageUrl: upData.url }),
    });
    const data = await safeJson(anRes);
    if(!anRes.ok) throw new Error(data.error || 'Analysis failed.');

    paletteLoading.style.display = 'none';
    if(!data.colors || !data.colors.length){
      paletteSummary.textContent = data.summary || 'Could not analyze this image.';
      paletteTemp.textContent = '';
      paletteSwatches.innerHTML = '';
      paletteAnalysis.classList.add('show');
      lastPaletteData = null;
      return;
    }
    lastPaletteData = data;
    paletteTemp.textContent = data.temperature || '';
    paletteSummary.textContent = data.summary || '';
    paletteSwatches.innerHTML = '';
    data.colors.forEach(c=>{
      const sw = document.createElement('div');
      sw.className = 'palette-swatch';
      sw.style.background = c.hex || '#888';
      sw.title = `${c.name}${c.hex ? ' ('+c.hex+')' : ''}`;
      paletteSwatches.appendChild(sw);
    });
    paletteAnalysis.classList.add('show');
  }catch(err){
    paletteLoading.style.display = 'none';
    paletteSummary.textContent = 'Palette analysis unavailable: ' + (err && err.message ? err.message : 'unknown error');
    paletteTemp.textContent = '';
    paletteSwatches.innerHTML = '';
    paletteAnalysis.classList.add('show');
    lastPaletteData = null;
  }
}

usePaletteBtn.addEventListener('click', ()=>{
  if(!lastPaletteData || !lastPaletteData.colors || !lastPaletteData.colors.length) return;
  const names = lastPaletteData.colors.map(c=>c.name).join(', ');
  const tempWord = lastPaletteData.temperature ? lastPaletteData.temperature + ' ' : '';
  const phrase = `${tempWord}palette -- ${names}`.trim();
  const current = autoPaintPrompt.value.trim();
  autoPaintPrompt.value = current ? `${current}, ${phrase}` : phrase;
});

const refOpacity = document.getElementById('refOpacity'), refOpVal = document.getElementById('refOpVal');
// Double duty, depending on what's actually on screen: with an Auto Paint
// result present, this is the result's own blend against the original photo
// (100% = full result, dial down to bring the original back through). With
// no result yet, it's the original trace-paper behavior -- fading the raw
// photo for drawing over it by hand.
refOpacity.addEventListener('input', ()=>{
  const v = refOpacity.value/100;
  if (autoPaintOverlay.style.display === 'block') {
    autoPaintOverlay.style.opacity = v;
  } else {
    refImg.style.opacity = v;
  }
  refOpVal.textContent = refOpacity.value;
  scheduleAutosave();
});
document.getElementById('traceChk').addEventListener('change', e=>{ paperCv.style.opacity = e.target.checked ? 0.32 : 1; scheduleAutosave(); });

const refAdjustToggle = document.getElementById('refAdjustToggle');
const refScaleSlider = document.getElementById('refScaleSlider');
const refScaleVal = document.getElementById('refScaleVal');
if (refAdjustToggle) refAdjustToggle.addEventListener('click', ()=> setTool('refmove'));
if (refScaleSlider) refScaleSlider.addEventListener('input', ()=>{
  refScaleAdj = Number(refScaleSlider.value)/100;
  refScaleVal.textContent = refScaleSlider.value;
  applyRefTransform();
  scheduleAutosave();
});
const refFitBtn = document.getElementById('refFitBtn');
if (refFitBtn) refFitBtn.addEventListener('click', ()=>{ resetRefTransform(); scheduleAutosave(); });

// ---------- Auto Paint ----------
const STYLE_PROMPTS = {
  charcoal: 'rendered as a charcoal sketch, soft smudged tonal shading, visible paper tooth',
  graphite: 'rendered as a graphite pencil drawing, fine hatching, precise linework',
  ink: 'rendered as an ink illustration, confident linework, high contrast',
  marker: 'rendered as a marker illustration, flat bold color blocking, clean edges',
  pastel: 'rendered as a soft pastel painting, chalky texture, blended color transitions',
  watercolor: 'rendered as a watercolor painting, transparent washes, visible paper texture, soft pooled edges, granulating pigment',
  acrylic: 'rendered as an acrylic painting, flat opaque color, crisp layered edges, matte surface',
  'oil-allaprima': 'rendered as an alla prima oil painting, wet-on-wet brushwork, visible brush strokes',
  'oil-impasto': 'rendered as an impasto oil painting, thick textured paint, heavy palette knife strokes',
  monochromatic: 'rendered in a strict monochromatic palette -- a single hue carried across every value from darkest shadow to lightest highlight, no other colors present',
};

const styleSel = document.getElementById('styleSel');
const autoPaintPrompt = document.getElementById('autoPaintPrompt');
const autoPaintBtn = document.getElementById('autoPaintBtn');
const autoPaintHint = document.getElementById('autoPaintHint');
const DEFAULT_AUTOPAINT_HINT = autoPaintHint.textContent;

// ---------- Art Prompting chips ----------
// Quick-add descriptors so the artist can build a real prompt (lighting,
// palette, composition, texture) by tapping instead of writing it out --
// each chip just appends its phrase into the same textarea Auto Paint reads.
document.querySelectorAll('#artPromptingBox .prompt-chip').forEach(chip=>{
  chip.addEventListener('click', ()=>{
    // Some chips (e.g. Artist Style) show a short label but need to append a
    // longer, disambiguated phrase -- data-prompt carries that; chips with no
    // data-prompt fall back to their visible text, unchanged from before.
    const phrase = (chip.dataset.prompt || chip.textContent).trim();
    const current = autoPaintPrompt.value.trim();
    autoPaintPrompt.value = current ? `${current}, ${phrase}` : phrase;
    chip.classList.add('active');
    setTimeout(()=>chip.classList.remove('active'), 180);
  });
});
const clearPromptBtn = document.getElementById('clearPromptBtn');
if (clearPromptBtn){
  clearPromptBtn.addEventListener('click', ()=>{ autoPaintPrompt.value = ''; });
}

// Keep the style dropdown roughly in sync with whichever brush tile is active,
// as a starting point -- the artist can still override it before painting.
document.querySelectorAll('.tile').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    const m = btn.dataset.medium, v = btn.dataset.variant;
    const key = (m === 'oil') ? `oil-${v}` : m;
    if (STYLE_PROMPTS[key]) styleSel.value = key;
  });
});

function hasReferencePhoto(){
  return !!(refImg.src && refImg.style.display !== 'none');
}

autoPaintBtn.addEventListener('click', async ()=>{
  const prompt = autoPaintPrompt.value.trim();
  const styleModifier = STYLE_PROMPTS[styleSel.value] || '';
  const withPhoto = hasReferencePhoto();

  if (!prompt && !withPhoto){
    autoPaintHint.textContent = 'Load a reference photo, or type a prompt above -- Auto Paint needs one of the two.';
    autoPaintHint.style.color = '#d87a3d';
    return;
  }

  autoPaintBtn.disabled = true;
  autoPaintBtn.textContent = 'Painting\u2026';
  autoPaintHint.style.color = '';
  autoPaintHint.textContent = withPhoto ? 'Uploading your reference photo\u2026' : 'Generating from your prompt\u2026';

  try {
    // Same connection the proven "Activate Q" button on the other Veridian Q
    // site uses: the model can't fetch a browser data: URL, so a loaded
    // reference photo is uploaded first to get a real https URL.
    let imageUrl;
    if (withPhoto) {
      // refImg.src is the 1600px-max copy kept for on-screen display/Trace
      // clarity -- fal's image-to-image model bills per megapixel of
      // whatever gets uploaded (currently ~$0.03/MP), and a 1600px photo
      // rounds up to 3MP ($0.09+/click) for no visible gain: the painted
      // result abstracts away fine photographic detail regardless, so a
      // second, further-downscaled copy made just for this upload (~1MP)
      // produces the same painting at roughly a third of the cost. The
      // on-screen reference and Trace feature are untouched -- they keep
      // using refImg.src at full 1600px.
      const uploadSrc = await resizeImageDataUrl(refImg.src, 1024);
      const photoBlob = dataUrlToBlob(uploadSrc);
      const form = new FormData();
      form.append('file', photoBlob, 'reference.jpg');
      const upRes = await fetch('/api/upload', { method: 'POST', body: form });
      const upData = await safeJson(upRes);
      if (!upRes.ok || !upData.url) throw new Error(upData.error || 'Reference photo upload failed.');
      imageUrl = upData.url;
      autoPaintHint.textContent = 'Repainting your reference photo\u2026';
    }

    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({
        prompt,
        styleModifier,
        imageUrl,
        pigments: activePigmentName ? [activePigmentName] : [],
      }),
    });
    const data = await safeJson(res);
    if (!data.ok) {
      if (data.testingLimitReached) {
        showTestingLimitModal(data.error);
        autoPaintHint.textContent = DEFAULT_AUTOPAINT_HINT;
        autoPaintBtn.disabled = false;
        autoPaintBtn.textContent = 'Auto Paint';
        return;
      }
      throw new Error(data.error || `Request failed (${res.status})`);
    }

    autoPaintOverlay.onload = ()=>{
      // The result is a separate overlay <img>, not baked into the canvas --
      // it shows at 100% (fully covering the original photo underneath) the
      // moment it lands, exactly like a direct image-to-image result should.
      // The artist dials Opacity down themselves afterward if they want to
      // blend back toward the original photo; nothing auto-fades anymore.
      autoPaintOverlay.style.display = 'block';
      autoPaintOverlay.style.opacity = 1;
      if (refOpacity) { refOpacity.value = 100; refOpVal.textContent = '100'; }
      // Trace is a manual-tracing aid for drawing over the RAW photo -- once
      // there's an Auto Paint result to look at instead, tracing the original
      // underneath it no longer makes sense, so it's disabled until the
      // result is cleared.
      const traceChk = document.getElementById('traceChk');
      if (traceChk) { traceChk.checked = false; traceChk.disabled = true; }
      paperCv.style.opacity = 1;
      scheduleAutosave();
      autoPaintHint.textContent = DEFAULT_AUTOPAINT_HINT;
      autoPaintBtn.disabled = false;
      autoPaintBtn.textContent = 'Auto Paint';
    };
    autoPaintOverlay.onerror = ()=>{
      autoPaintHint.textContent = 'Image generated but failed to load into the canvas.';
      autoPaintHint.style.color = '#d87a3d';
      autoPaintBtn.disabled = false;
      autoPaintBtn.textContent = 'Auto Paint';
    };
    // Routed through our own origin (see api/proxy-image) rather than set
    // directly to fal's URL: a cross-origin image, even one fal intends to be
    // CORS-friendly, can taint the canvas if any redirect or CDN edge along
    // the way drops the CORS header -- and a tainted canvas fails export's
    // toDataURL() silently. Same-origin bytes can never taint a canvas.
    autoPaintOverlay.src = '/api/proxy-image?url=' + encodeURIComponent(data.imageUrl);
  } catch (err) {
    autoPaintHint.textContent = `Auto Paint failed: ${err.message}`;
    autoPaintHint.style.color = '#d87a3d';
    autoPaintBtn.disabled = false;
    autoPaintBtn.textContent = 'Auto Paint';
  }
});

// ---------- Rulers: Fibonacci spiral + proportion grids ----------
function fibonacciOverlaySVG(W,H,angle){
  // The real Fibonacci/golden-ratio cascade (squares shrinking in toward a
  // spiral) only comes out right when the starting rectangle is actually in
  // Fibonacci proportions (~1.618:1) -- a standard art-canvas size like
  // 16x20 or 9x12 is nowhere near that ratio, and peeling squares off a
  // non-golden rectangle collapses after one step instead of cascading.
  // So: build the classic cascade in its own natural unit space (a true
  // 55x34 Fibonacci rectangle), then stretch that whole diagram -- squares,
  // spiral and all -- to exactly fill the selected Canvas Size's frame.
  const { wInches, hInches } = currentCanvasSizeInches();
  const aspect = wInches/hInches;
  let gw, gh;
  if (W/aspect <= H) { gw = W; gh = W/aspect; } else { gh = H; gw = H*aspect; }
  const ox=(W-gw)/2, oy=(H-gh)/2;

  // The peel loop below only cascades correctly starting from a landscape
  // (wider-than-tall) 55x34 Fibonacci rectangle -- so that's always what we
  // feed it. If the target canvas is portrait, we rotate the mapping instead
  // of the math: the unit rect's long side (55) lands on the canvas's long
  // side, its short side (34) on the canvas's short side.
  const unitW = 55, unitH = 34;
  const portrait = gh >= gw;
  const scaleLong = (portrait ? gh : gw) / unitW;
  const scaleShort = (portrait ? gw : gh) / unitH;
  const toReal = portrait
    ? (ux,uy) => [ox + uy*scaleShort, oy + ux*scaleLong]
    : (ux,uy) => [ox + ux*scaleLong, oy + uy*scaleShort];

  let rx=0, ry=0, rw=unitW, rh=unitH, dir=0;
  const squares=[];
  for(let i=0;i<9;i++){
    if(rw<1||rh<1) break;
    const s = Math.min(rw,rh);
    let sq={s};
    if(dir===0){ sq.x=rx; sq.y=ry; rx+=s; rw-=s; }
    else if(dir===1){ sq.x=rx; sq.y=ry+rh-s; rh-=s; }
    else if(dir===2){ sq.x=rx+rw-s; sq.y=ry; rw-=s; }
    else { sq.x=rx; sq.y=ry; ry+=s; rh-=s; }
    sq.dir=dir;
    squares.push(sq);
    dir=(dir+1)%4;
  }
  const corners = sq => ({
    TL:{x:sq.x,y:sq.y}, TR:{x:sq.x+sq.s,y:sq.y},
    BL:{x:sq.x,y:sq.y+sq.s}, BR:{x:sq.x+sq.s,y:sq.y+sq.s}
  });
  const START=['TL','BL','BR','TR'], END=['BR','TR','TL','BL'], CENTER=['TR','TL','BL','BR'];
  let d='';
  squares.forEach((sq,i)=>{
    const c = corners(sq);
    const cc = c[CENTER[sq.dir]], p0 = c[START[sq.dir]], p1 = c[END[sq.dir]];
    const a0 = Math.atan2(p0.y-cc.y, p0.x-cc.x);
    let a1 = Math.atan2(p1.y-cc.y, p1.x-cc.x);
    let da = a1-a0;
    while(da<=-Math.PI) da+=2*Math.PI;
    while(da>Math.PI) da-=2*Math.PI;
    const steps=14, pts=[];
    for(let k=0;k<=steps;k++){
      const a = a0 + da*(k/steps);
      const [rxp,ryp] = toReal(cc.x+sq.s*Math.cos(a), cc.y+sq.s*Math.sin(a));
      pts.push(`${rxp.toFixed(1)},${ryp.toFixed(1)}`);
    }
    d += (i===0?'M':'L') + pts.join(' L ');
  });
  const squaresSVG = squares.map(sq=>{
    const [rxp,ryp] = toReal(sq.x, sq.y);
    const rw2 = (sq.s*(portrait?scaleShort:scaleLong)).toFixed(1);
    const rh2 = (sq.s*(portrait?scaleLong:scaleShort)).toFixed(1);
    return `<rect x="${rxp.toFixed(1)}" y="${ryp.toFixed(1)}" width="${rw2}" height="${rh2}" fill="none" stroke="currentColor" stroke-opacity=".85" stroke-width="1.5"/>`;
  }).join('');
  const rot = angle ? ` transform="rotate(${angle} ${(W/2).toFixed(1)} ${(H/2).toFixed(1)})"` : '';
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:100%;position:absolute;left:0;top:0;color:var(--gold);"><g${rot}>${squaresSVG}<path d="${d}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-opacity=".9"/></g></svg>`;
}
// Grid 1 -- a real measurement grid: lines spaced by actual inches/cm/mm of the
// physical piece (from the Export panel's Width/Height), each line numbered.
// Because this overlay lives in the same baseW x baseH viewBox as the canvas,
// and the canvas's on-screen size is what the zoom slider scales, the grid
// (lines and numbers both) scales right along with it -- shrink to 60% and
// the numbers shrink too, exactly like a real ruler held up to the screen.
function niceUnitStep(pxPerUnit){
  const candidates=[1,2,5,10,20,25,50,100,200,250,500,1000];
  for(const c of candidates){ if(pxPerUnit*c>=26) return c; }
  return candidates[candidates.length-1];
}
function currentCanvasSizeInches(){
  const parts = (canvasSizeSel.value || '8x10').split('x').map(Number);
  return { wInches: parts[0]||8, hInches: parts[1]||10 };
}
function measurementGridSVG(W,H,unit){
  const { wInches, hInches } = currentCanvasSizeInches();
  const unitInInches = unit==='in' ? 1 : (unit==='cm' ? 1/2.54 : 1/25.4);
  const pxPerUnitX = (W/wInches) * unitInInches;
  const pxPerUnitY = (H/hInches) * unitInInches;
  const stepX = niceUnitStep(pxPerUnitX);
  const stepY = niceUnitStep(pxPerUnitY);
  const totalX = wInches/unitInInches, totalY = hInches/unitInInches;
  const color = '#000000'; // black, like a real ruler laid on the piece
  const fs = Math.max(9, Math.min(W,H)*0.014);
  let lines='', labels='';
  for(let u=stepX; u<totalX; u+=stepX){
    const x=u*pxPerUnitX;
    lines += `<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${H}" stroke="${color}" stroke-width="1.3" stroke-opacity="1"/>`;
    labels += `<text x="${(x+4).toFixed(1)}" y="${(fs+4).toFixed(1)}" fill="${color}" font-size="${fs.toFixed(1)}" font-family="Georgia,serif" font-weight="700" opacity="1">${u}</text>`;
  }
  for(let u=stepY; u<totalY; u+=stepY){
    const y=u*pxPerUnitY;
    lines += `<line x1="0" y1="${y.toFixed(1)}" x2="${W}" y2="${y.toFixed(1)}" stroke="${color}" stroke-width="1.3" stroke-opacity="1"/>`;
    labels += `<text x="4" y="${(y-4).toFixed(1)}" fill="${color}" font-size="${fs.toFixed(1)}" font-family="Georgia,serif" font-weight="700" opacity="1">${u}</text>`;
  }
  const unitLabel = unit==='in' ? 'in' : unit;
  labels += `<text x="${(W-6).toFixed(1)}" y="${(H-8).toFixed(1)}" fill="${color}" font-size="${fs.toFixed(1)}" font-family="Georgia,serif" font-weight="700" opacity="1" text-anchor="end">1 ${unitLabel} grid — ${wInches}×${hInches}in canvas</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:100%;position:absolute;left:0;top:0;">${lines}${labels}</svg>`;
}

// Grid 2 -- a perspective grid: 1/2/3-point, for training the eye on
// convergence the same way the measurement grid trains it on proportion.
function perspectiveGridSVG(W,H,points){
  const color = '#000000'; // black lines, numbered, so it reads like a real tool
  const horizonY = H*0.42;
  const N = 10;
  const edgePts = [];
  for(let i=0;i<=N;i++){ edgePts.push([W*i/N,0]); edgePts.push([W*i/N,H]); }
  for(let i=1;i<N;i++){ edgePts.push([0,H*i/N]); edgePts.push([W,H*i/N]); }
  let lines = `<line x1="0" y1="${horizonY.toFixed(1)}" x2="${W}" y2="${horizonY.toFixed(1)}" stroke="${color}" stroke-width="1.8" stroke-opacity="1" stroke-dasharray="7 6"/>`;
  const vpDot = (x,y)=> `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${color}"/>`;
  const rayTo = (vx,vy,x,y)=> `<line x1="${vx.toFixed(1)}" y1="${vy.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${color}" stroke-width="1.1" stroke-opacity=".8"/>`;
  if (points===1){
    const vp=[W/2,horizonY];
    edgePts.forEach(([x,y])=> lines += rayTo(vp[0],vp[1],x,y));
    lines += vpDot(vp[0],vp[1]);
  } else if (points===2){
    const vp1=[-W*0.65,horizonY], vp2=[W*1.65,horizonY];
    edgePts.forEach(([x,y])=>{ lines += rayTo(vp1[0],vp1[1],x,y); lines += rayTo(vp2[0],vp2[1],x,y); });
  } else {
    const vp1=[-W*0.65,horizonY], vp2=[W*1.65,horizonY], vp3=[W/2,H*1.75];
    edgePts.forEach(([x,y])=>{ lines += rayTo(vp1[0],vp1[1],x,y); lines += rayTo(vp2[0],vp2[1],x,y); });
    for(let i=0;i<=N;i++){ const x=W*i/N; lines += rayTo(x,0,vp3[0],vp3[1]); lines += rayTo(x,H,vp3[0],vp3[1]); }
  }
  // Numbered ruler ticks along the horizon, in inches of the chosen Canvas
  // Size, so the convergence lines above can be read against real measurements.
  const { wInches } = currentCanvasSizeInches();
  const pxPerInch = W/wInches;
  const step = niceUnitStep(pxPerInch);
  const fs = Math.max(9, Math.min(W,H)*0.013);
  let ticks = '';
  for(let u=step; u<wInches; u+=step){
    const x = u*pxPerInch;
    ticks += `<line x1="${x.toFixed(1)}" y1="${(horizonY-7).toFixed(1)}" x2="${x.toFixed(1)}" y2="${(horizonY+7).toFixed(1)}" stroke="${color}" stroke-width="1.6" stroke-opacity="1"/>`;
    ticks += `<text x="${(x+3).toFixed(1)}" y="${(horizonY-10).toFixed(1)}" fill="${color}" font-size="${fs.toFixed(1)}" font-family="Georgia,serif" font-weight="700" opacity="1">${u}</text>`;
  }
  const pointLabel = points===1?'1-Point':points===2?'2-Point':'3-Point';
  ticks += `<text x="${(W-6).toFixed(1)}" y="${(H-8).toFixed(1)}" fill="${color}" font-size="${fs.toFixed(1)}" font-family="Georgia,serif" font-weight="700" opacity="1" text-anchor="end">${pointLabel} perspective — horizon ticks in inches</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:100%;position:absolute;left:0;top:0;overflow:hidden;">${lines}${ticks}</svg>`;
}

const rulerOverlay = document.getElementById('rulerOverlay');
const gridUnitRow = document.getElementById('gridUnitRow');
const gridUnitSel = document.getElementById('gridUnitSel');
const perspectiveRow = document.getElementById('perspectiveRow');
const perspectiveSel = document.getElementById('perspectiveSel');
const canvasSizeRow = document.getElementById('canvasSizeRow');
const canvasSizeSel = document.getElementById('canvasSizeSel');
const fibAngleRow = document.getElementById('fibAngleRow');
const fibAngleSel = document.getElementById('fibAngleSel');
let activeRuler = null;
function renderRuler(){
  fibAngleRow.style.display = (activeRuler==='fibonacci') ? 'flex' : 'none';
  gridUnitRow.style.display = (activeRuler==='grid1') ? 'flex' : 'none';
  perspectiveRow.style.display = (activeRuler==='grid2') ? 'flex' : 'none';
  canvasSizeRow.style.display = (activeRuler==='grid1' || activeRuler==='grid2') ? 'flex' : 'none';
  if(activeRuler==='fibonacci') rulerOverlay.innerHTML = fibonacciOverlaySVG(baseW, baseH, Number(fibAngleSel.value));
  else if(activeRuler==='grid1') rulerOverlay.innerHTML = measurementGridSVG(baseW, baseH, gridUnitSel.value);
  else if(activeRuler==='grid2') rulerOverlay.innerHTML = perspectiveGridSVG(baseW, baseH, Number(perspectiveSel.value));
  else rulerOverlay.innerHTML = '';
}
document.querySelectorAll('.ruler-tile').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    const r = btn.dataset.ruler;
    activeRuler = (activeRuler===r) ? null : r;
    document.querySelectorAll('.ruler-tile').forEach(b=>b.classList.remove('active'));
    if(activeRuler) btn.classList.add('active');
    renderRuler();
    if(!activeRuler) hideRulerReadout();
  });
});
gridUnitSel.addEventListener('change', renderRuler);
perspectiveSel.addEventListener('change', renderRuler);
canvasSizeSel.addEventListener('change', renderRuler);
fibAngleSel.addEventListener('change', renderRuler);

// ---------- ruler touch/cursor readout ----------
// Pure overlay -- reads pointer position and shows it as real numbers
// (inches/cm/mm for the measurement grid, inches along the horizon for the
// perspective grid, percent of the canvas for Fibonacci). Never touches
// strokes or layers, so there's zero risk to the actual painting; it's a
// training aid for working a small area accurately and building a feel for
// proportion and angle, the same way a real ruler laid on a canvas would be.
const rulerReadout = document.getElementById('rulerReadout');
function hideRulerReadout(){ rulerReadout.style.display = 'none'; }
function updateRulerReadout(e){
  if(!activeRuler){ hideRulerReadout(); return; }
  const rect = cv.getBoundingClientRect();
  const px = e.clientX - rect.left, py = e.clientY - rect.top;
  if(px<0 || py<0 || px>rect.width || py>rect.height){ hideRulerReadout(); return; }
  const W = cv.width, H = cv.height;
  const bx = px * (W/rect.width), by = py * (H/rect.height);
  let text = '';
  if(activeRuler==='grid1'){
    const { wInches, hInches } = currentCanvasSizeInches();
    const unit = gridUnitSel.value;
    const unitInInches = unit==='in' ? 1 : (unit==='cm' ? 1/2.54 : 1/25.4);
    const unitLabel = unit==='in' ? 'in' : unit;
    const ux = (bx/W) * wInches / unitInInches;
    const uy = (by/H) * hInches / unitInInches;
    text = `${ux.toFixed(2)} ${unitLabel}  ·  ${uy.toFixed(2)} ${unitLabel}`;
  } else if(activeRuler==='grid2'){
    const { wInches } = currentCanvasSizeInches();
    const ux = (bx/W) * wInches;
    const horizonY = H*0.42;
    const dyFromHorizon = (by - horizonY) / H * 100;
    text = `${ux.toFixed(2)} in from left  ·  ${dyFromHorizon>=0?'+':''}${dyFromHorizon.toFixed(0)}% from horizon`;
  } else if(activeRuler==='fibonacci'){
    text = `${((bx/W)*100).toFixed(0)}%  ·  ${((by/H)*100).toFixed(0)}%`;
  }
  rulerReadout.textContent = text;
  // Keep the label from running off the right/bottom edge of the canvas.
  const offsetX = px > rect.width-160 ? -170 : 16;
  const offsetY = py > rect.height-40 ? -32 : 16;
  rulerReadout.style.left = (px+offsetX)+'px';
  rulerReadout.style.top = (py+offsetY)+'px';
  rulerReadout.style.display = 'block';
}
cv.addEventListener('pointermove', updateRulerReadout);
cv.addEventListener('pointerdown', updateRulerReadout);
cv.addEventListener('pointerleave', hideRulerReadout);

// ---------- Adjust: global value + the 8 adjustment sliders ----------
let valueAdjust = 100; // percent, 100 = neutral
let adj = {contrast:0, tint:0, shadow:0, highlight:0, saturation:0, warm:0, cool:0, sharp:0};
const valueSlider = document.getElementById('valueSlider');
const valueVal = document.getElementById('valueVal');
const sharpenMatrix = document.getElementById('sharpenMatrix');

// ---------- 3D Light: simulated raking light over painted texture ----------
// Reads the painting's own luminance as a height map (lightingFx SVG filter,
// defined in page.tsx) and relights it -- ridges (bright strokes / impasto
// edges) catch a specular highlight, valleys (darker recesses) sit in
// diffuse shadow. Same url(#filterId) mechanism the Sharpen slider already
// uses, so it rides the existing stage.style.filter / octx.filter pipeline
// and bakes into export for free, with no separate per-pixel pass needed.
let light3D = false;
let lightAngle = 235; // azimuth, degrees
let lightDepth = 40;  // 0-100 -> surfaceScale (bump exaggeration)
let lightShine = 30;  // 0-100 -> specularConstant (gloss strength)
const light3DChk = document.getElementById('light3DChk');
const lightAngleSlider = document.getElementById('lightAngle');
const lightDepthSlider = document.getElementById('lightDepth');
const lightShineSlider = document.getElementById('lightShine');
const lightAngleVal = document.getElementById('lightAngleVal');
const lightDepthVal = document.getElementById('lightDepthVal');
const lightShineVal = document.getElementById('lightShineVal');
const lightDiffuseEl = document.getElementById('lightDiffuse');
const lightSpecularEl = document.getElementById('lightSpecular');
const lightDistantD = document.getElementById('lightDistantD');
const lightDistantS = document.getElementById('lightDistantS');
function updateLightingFilterAttrs(){
  if (!lightDiffuseEl || !lightSpecularEl) return;
  const surfaceScale = (lightDepth/100) * 12;       // 0 - 12
  const specularConstant = (lightShine/100) * 1.1;  // 0 - 1.1
  lightDiffuseEl.setAttribute('surfaceScale', surfaceScale.toFixed(2));
  lightSpecularEl.setAttribute('surfaceScale', surfaceScale.toFixed(2));
  lightSpecularEl.setAttribute('specularConstant', specularConstant.toFixed(2));
  if (lightDistantD) lightDistantD.setAttribute('azimuth', lightAngle);
  if (lightDistantS) lightDistantS.setAttribute('azimuth', lightAngle);
}
if (light3DChk){
  light3DChk.addEventListener('change', ()=>{
    light3D = light3DChk.checked;
    [lightAngleSlider, lightDepthSlider, lightShineSlider].forEach(sl=>{ if (sl) sl.disabled = !light3D; });
    applyAdjustments();
  });
}
if (lightAngleSlider) lightAngleSlider.addEventListener('input', ()=>{
  lightAngle = Number(lightAngleSlider.value);
  lightAngleVal.textContent = lightAngleSlider.value;
  applyAdjustments();
});
if (lightDepthSlider) lightDepthSlider.addEventListener('input', ()=>{
  lightDepth = Number(lightDepthSlider.value);
  lightDepthVal.textContent = lightDepthSlider.value;
  applyAdjustments();
});
if (lightShineSlider) lightShineSlider.addEventListener('input', ()=>{
  lightShine = Number(lightShineSlider.value);
  lightShineVal.textContent = lightShineSlider.value;
  applyAdjustments();
});

function adjustFilterString(){
  const brightnessPct = valueAdjust * (1 + adj.shadow*0.002) * (1 + adj.highlight*0.001);
  const contrastPct = 100 * (1 - adj.shadow*0.0015) * (1 + adj.highlight*0.002) * (1 + adj.contrast*0.005);
  const saturatePct = 100 * (1 + adj.saturation*0.008);
  const sepiaPct = Math.max(0, adj.warm*0.6);
  const hueDeg = adj.tint*0.9 - adj.cool*0.9;
  let f = `brightness(${brightnessPct.toFixed(1)}%) contrast(${Math.max(0,contrastPct).toFixed(1)}%) saturate(${Math.max(0,saturatePct).toFixed(1)}%)`;
  if (sepiaPct>0.1) f += ` sepia(${sepiaPct.toFixed(1)}%)`;
  if (Math.abs(hueDeg)>0.1) f += ` hue-rotate(${hueDeg.toFixed(1)}deg)`;
  if (adj.sharp>0){
    const k = adj.sharp/100*0.6;
    sharpenMatrix.setAttribute('kernelMatrix', `0 ${-k} 0 ${-k} ${(1+4*k).toFixed(3)} ${-k} 0 ${-k} 0`);
    f += ' url(#sharpenFx)';
  }
  return f;
}
// 3D Light is deliberately NOT folded into adjustFilterString(). That string
// gets set as ctx.filter on an offscreen context during export, where
// fullRedraw() then makes many separate drawImage calls (paper, reference,
// each layer...) -- an expensive SVG filter chain like feDiffuseLighting +
// feSpecularLighting running on EVERY one of those calls instead of once at
// the end turned a sub-second export into multiple minutes. It's applied
// instead as (a) one extra term appended only for the live on-screen
// stage.style.filter below, where it's a single CSS paint of one DOM layer
// and cheap, and (b) a single final composite pass in applyLightingPostProcess()
// for export, after the painting is fully rendered.
function applyAdjustments(){
  let f = adjustFilterString();
  if (light3D){
    updateLightingFilterAttrs();
    f += ' url(#lightingFx)';
  }
  stage.style.filter = f;
}
function applyLightingPostProcess(sourceCanvas){
  if (!light3D) return;
  updateLightingFilterAttrs();
  const lit = document.createElement('canvas');
  lit.width = sourceCanvas.width; lit.height = sourceCanvas.height;
  const lctx = lit.getContext('2d');
  lctx.filter = 'url(#lightingFx)';
  lctx.drawImage(sourceCanvas, 0, 0);
  const octx = sourceCanvas.getContext('2d');
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.filter = 'none';
  octx.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
  octx.drawImage(lit, 0, 0);
}
valueSlider.addEventListener('input', ()=>{
  valueAdjust = Number(valueSlider.value);
  valueVal.textContent = valueAdjust;
  applyAdjustments();
});
document.querySelectorAll('.adj-slider').forEach(sl=>{
  const key = sl.id.replace('adj','').replace(/^./, c=>c.toLowerCase());
  if (!(key in adj)) return; // skip the 3D Light sliders -- they have their own listeners above
  const out = document.getElementById(sl.id+'Val');
  sl.addEventListener('input', ()=>{
    adj[key] = Number(sl.value);
    out.textContent = sl.value;
    applyAdjustments();
  });
});
document.getElementById('adjResetBtn').addEventListener('click', ()=>{
  valueAdjust = 100; valueSlider.value = 100; valueVal.textContent = 100;
  Object.keys(adj).forEach(k=>{
    adj[k] = 0;
    const el = document.getElementById('adj'+k.charAt(0).toUpperCase()+k.slice(1));
    if(el){ el.value = 0; document.getElementById(el.id+'Val').textContent = 0; }
  });
  light3D = false; lightAngle = 235; lightDepth = 40; lightShine = 30;
  if (light3DChk) light3DChk.checked = false;
  [[lightAngleSlider, lightAngleVal, 235], [lightDepthSlider, lightDepthVal, 40], [lightShineSlider, lightShineVal, 30]].forEach(([sl, val, def])=>{
    if (sl){ sl.value = def; sl.disabled = true; }
    if (val) val.textContent = def;
  });
  stage.style.filter = '';
});

// ---------- Projects: separate named canvases, each with its own autosave ----------
// Still local-only (no backend/auth yet) -- a "project" is just its own
// autosave slot plus a name/description in a small registry, so more than
// one piece can be going at once without one overwriting another.
const LEGACY_AUTOSAVE_KEY = 'vq-autosave-v1'; // the old single-slot key, pre-Projects
const PROJECTS_KEY = 'vq-projects-v1';
const ACTIVE_PROJECT_KEY = 'vq-active-project-v1';
function projectDataKey(id){ return 'vq-project-data-v1:' + id; } // legacy localStorage key, read for one-time migration only -- see below
function makeProjectId(){ return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

// ---------- Project blob storage: IndexedDB, not localStorage ----------
// Each project's actual painting data (strokes/layers/etc) used to live in
// localStorage, one key per project. Strokes from bucket-fill and
// move/selection tools embed a full-canvas PNG dataURL each -- easily
// several hundred KB apiece -- and localStorage's whole-origin quota is
// typically only 5-10MB, shared across every project. Once that filled up,
// localStorage.setItem started throwing, and the old code caught that error
// and silently discarded it ("autosave is best-effort, give up quietly").
// That's precisely what "the fix is saved but doesn't work, I have to start
// over with each new item" looks like from the outside: saves were quietly
// failing with no error shown, so nothing a user did after the quota filled
// up ever actually persisted, new project or old. IndexedDB's quota is far
// larger (generally hundreds of MB or more) and is built for blobs like
// this, so the project data itself now lives there; the small registry
// (project list, which one is active) stays in localStorage since it's
// tiny and a couple of call sites need to read it synchronously.
const IDB_NAME = 'vq-projects-db';
const IDB_STORE = 'projects';
let idbOpenPromise = null;
function openProjectsDB(){
  if (idbOpenPromise) return idbOpenPromise;
  idbOpenPromise = new Promise((resolve)=>{
    if (!('indexedDB' in window)){ resolve(null); return; }
    let req;
    try{ req = indexedDB.open(IDB_NAME, 1); }catch(e){ resolve(null); return; }
    req.onupgradeneeded = ()=>{ try{ req.result.createObjectStore(IDB_STORE); }catch(e){ /* already exists */ } };
    req.onsuccess = ()=> resolve(req.result);
    // IndexedDB can be unavailable (e.g. some browsers' private-browsing modes) --
    // resolve(null) rather than reject, so callers fall back instead of breaking.
    req.onerror = ()=> resolve(null);
  });
  return idbOpenPromise;
}
async function idbGet(id){
  const db = await openProjectsDB();
  if (!db) return undefined;
  return new Promise((resolve)=>{
    try{
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(id);
      req.onsuccess = ()=> resolve(req.result);
      req.onerror = ()=> resolve(undefined);
    }catch(e){ resolve(undefined); }
  });
}
async function idbSet(id, value){
  const db = await openProjectsDB();
  if (!db) throw new Error('indexeddb-unavailable');
  return new Promise((resolve, reject)=>{
    try{
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, id);
      tx.oncomplete = ()=> resolve();
      tx.onerror = ()=> reject(tx.error || new Error('indexeddb-write-failed'));
      tx.onabort = ()=> reject(tx.error || new Error('indexeddb-write-aborted'));
    }catch(e){ reject(e); }
  });
}
async function idbDelete(id){
  const db = await openProjectsDB();
  if (!db) return;
  return new Promise((resolve)=>{
    try{
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = ()=> resolve();
      // Best-effort: a project row that fails to delete from IndexedDB is
      // orphaned storage, not data loss -- it's already gone from the
      // projects list and can't be reached again either way.
      tx.onerror = ()=> resolve();
      tx.onabort = ()=> resolve();
    }catch(e){ resolve(); }
  });
}

// Autosave failures used to be entirely invisible -- the whole point of
// this change is that they no longer are. Shown once per page load so a
// real problem (e.g. disk genuinely full) surfaces instead of hiding.
let saveWarningShown = false;
function warnSaveFailed(reason){
  const reasonText = (reason && (reason.name || reason.message)) ? (reason.name ? reason.name + (reason.message ? ': ' + reason.message : '') : String(reason.message)) : String(reason);
  console.error('[Veridian Q] autosave failed:', reason);
  if (saveWarningShown) return;
  saveWarningShown = true;
  try{
    const bar = document.createElement('div');
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#3a2a10;color:#f2d9a0;padding:10px 16px;font:12px/1.4 system-ui,sans-serif;text-align:center;border-bottom:2px solid #c5a059;';
    const msg = document.createElement('span');
    msg.textContent = "Couldn't save your last change (" + reasonText + "). Export your work now (Export panel) to be safe.";
    bar.appendChild(msg);
    const closeBtn = document.createElement('span');
    closeBtn.textContent = ' ✕';
    closeBtn.style.cssText = 'cursor:pointer;padding:0 6px;font-weight:bold;';
    closeBtn.addEventListener('click', ()=> bar.remove());
    bar.appendChild(closeBtn);
    document.body.appendChild(bar);
  }catch(e){ /* best-effort -- never let the warning itself break the app */ }
}

let projects = [];
let activeProjectId = null;

// Sets up the registry the first time this feature runs. Critical: if
// someone already has real work saved under the old single autosave slot,
// it must become a named project, not silently vanish.
function ensureProjectsInitialized(){
  let raw;
  try{ raw = localStorage.getItem(PROJECTS_KEY); }catch(e){ raw = null; }
  let existing = null;
  try{ existing = raw ? JSON.parse(raw) : null; }catch(e){ existing = null; }
  if (Array.isArray(existing) && existing.length){
    projects = existing;
    let active;
    try{ active = localStorage.getItem(ACTIVE_PROJECT_KEY); }catch(e){ active = null; }
    activeProjectId = (active && projects.some(p=>p.id===active)) ? active : projects[0].id;
    return;
  }
  const now = Date.now();
  const id = makeProjectId();
  let legacyRaw;
  try{ legacyRaw = localStorage.getItem(LEGACY_AUTOSAVE_KEY); }catch(e){ legacyRaw = null; }
  if (legacyRaw){
    projects = [{ id, name: 'My First Project', description: '', createdAt: now, updatedAt: now }];
    try{ localStorage.setItem(projectDataKey(id), legacyRaw); }catch(e){ /* best-effort */ } // carries real saved work over as-is
  } else {
    projects = [{ id, name: 'Untitled Project', description: '', createdAt: now, updatedAt: now }];
  }
  activeProjectId = id;
  try{
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects));
    localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId);
  }catch(e){ /* best-effort */ }
}
function activeProject(){ return projects.find(p=>p.id===activeProjectId) || null; }

const projectSwitcher = document.getElementById('projectSwitcher');
const activeProjectDesc = document.getElementById('activeProjectDesc');
function renderProjectSwitcher(){
  projectSwitcher.innerHTML = '';
  projects.forEach(p=>{
    const opt = document.createElement('option');
    opt.value = p.id; opt.textContent = p.name;
    if (p.id === activeProjectId) opt.selected = true;
    projectSwitcher.appendChild(opt);
  });
  const p = activeProject();
  const hasDesc = !!(p && p.description);
  activeProjectDesc.textContent = hasDesc ? p.description : '';
  activeProjectDesc.style.display = hasDesc ? '' : 'none';
}
projectSwitcher.addEventListener('change', ()=>{
  if (projectSwitcher.value && projectSwitcher.value !== activeProjectId) switchToProject(projectSwitcher.value).catch(e=>warnSaveFailed(e));
});

// Resets every piece of in-memory canvas state to a blank starting point --
// used only when opening a brand-new project. An ordinary reload never
// calls this; restoreProject() below handles that case by loading the
// active project's own saved data instead.
function resetCanvasStateToBlank(){
  strokes = [];
  layers = [{ id: 1, name: 'Layer 1', visible: true, opacity: 1 }];
  activeLayerId = 1; nextLayerId = 2;
  medium = 'graphite'; variant = 'hb';
  color = '#1a1a1a'; colorPicker.value = color; activePigmentName = null;
  brushSize = 14; sizeSlider.value = brushSize; sizeVal.textContent = brushSize;
  paperType = 'paynesgrey'; surfaceSel.value = paperType; updateSurfacePreview();
  if (canvasSizeSel) { canvasSizeSel.value = '8x10'; renderRuler(); }
  const adjResetBtn = document.getElementById('adjResetBtn');
  if (adjResetBtn) adjResetBtn.click();
  refImg.style.display = 'none'; refImg.src = '';
  resetRefTransform();
  autoPaintOverlay.style.display = 'none'; autoPaintOverlay.src = '';
  const traceChk0 = document.getElementById('traceChk');
  if (traceChk0) { traceChk0.checked = false; traceChk0.disabled = false; }
  paperCv.style.opacity = 1;
  hidePaletteAnalysis();
}

async function switchToProject(id){
  if (!projects.some(p=>p.id===id) || id === activeProjectId) return;
  await saveProject(); // flush whatever was just being worked on before leaving it
  activeProjectId = id;
  try{ localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId); }catch(e){ /* best-effort */ }
  resetCanvasStateToBlank();
  await restoreProject();
  renderProjectSwitcher();
  renderLayersPanel();
  redrawLiveStrokes();
}

// Deletes a project permanently: its entry in the projects list, its saved
// canvas data (IndexedDB, plus any legacy localStorage copy), and -- if it
// was the active one -- switches to whatever project is left, or starts a
// fresh blank one if this was the last project standing.
async function deleteProject(id){
  const p = projects.find(x=>x.id===id);
  if (!p) return;
  const ok = window.confirm(`Delete "${p.name}"? This removes all of its saved work and can't be undone.`);
  if (!ok) return;

  const wasActive = id === activeProjectId;
  projects = projects.filter(x=>x.id!==id);
  try{ localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects)); }catch(e){ warnSaveFailed(e); }
  try{ localStorage.removeItem(projectDataKey(id)); }catch(e){ /* best-effort */ }
  await idbDelete(id);

  if (!wasActive){ renderProjectSwitcher(); return; }

  if (projects.length){
    activeProjectId = projects[0].id;
    try{ localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId); }catch(e){ /* best-effort */ }
    resetCanvasStateToBlank();
    await restoreProject();
  } else {
    const now = Date.now();
    const newId = makeProjectId();
    projects = [{ id: newId, name: 'Untitled Project', description: '', createdAt: now, updatedAt: now }];
    activeProjectId = newId;
    try{
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects));
      localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId);
    }catch(e){ /* best-effort */ }
    resetCanvasStateToBlank();
  }
  renderProjectSwitcher();
  renderLayersPanel();
  redrawLiveStrokes();
}
document.getElementById('deleteProjectBtn').addEventListener('click', ()=>{
  deleteProject(activeProjectId).catch(e=>warnSaveFailed(e));
});

const projectModal = document.getElementById('projectModal');
const newProjectName = document.getElementById('newProjectName');
const newProjectDesc = document.getElementById('newProjectDesc');
const projectModalError = document.getElementById('projectModalError');
function openProjectModal(){
  newProjectName.value = ''; newProjectDesc.value = '';
  projectModalError.style.display = 'none';
  projectModal.classList.add('open');
  setTimeout(()=> newProjectName.focus(), 0);
}
function closeProjectModal(){ projectModal.classList.remove('open'); }
document.getElementById('addProjectBtn').addEventListener('click', openProjectModal);
document.getElementById('cancelProjectBtn').addEventListener('click', closeProjectModal);
document.getElementById('confirmAddProjectBtn').addEventListener('click', ()=>{
  const name = newProjectName.value.trim();
  if (!name){ projectModalError.textContent = 'Give the project a name.'; projectModalError.style.display = ''; return; }
  const now = Date.now();
  const id = makeProjectId();
  projects.push({ id, name, description: newProjectDesc.value.trim(), createdAt: now, updatedAt: now });
  try{ localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects)); }catch(e){ warnSaveFailed(e); }
  closeProjectModal();
  switchToProject(id).catch(e=>warnSaveFailed(e));
});

// ---------- Autosave: keeps the active project's work in this browser across reloads ----------
let autosaveTimer = null;
// Tracks whether there is a change that hasn't actually finished writing to
// storage yet. This is the thing that made "I refreshed right after I was
// still looking at it" lose work: saveProject() is async (it awaits an
// IndexedDB transaction), and a plain beforeunload handler that calls an
// async function does NOT make the browser wait for it -- the tab can
// actually unload mid-write. pendingSave lets beforeunload tell the
// difference between "nothing to lose" and "a write is still in flight",
// and warn the browser's own "leave site? changes may not be saved" prompt
// in the latter case, which buys the in-flight write time to land.
let pendingSave = false;
function scheduleAutosave(){
  pendingSave = true;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(()=>{ saveProject(); }, 600);
}
// The reference photo and Auto Paint result ARE persisted (per-project) and
// restored below. They used to be deliberately excluded: this used to be a
// single autosave slot shared by the whole browser/origin, so a photo
// loaded in one tab would silently reappear in any other project -- "the
// link loaded with someone else's/an old reference, that should be blank".
// That bug was about the one-shared-slot design, not about restoring the
// reference at all -- now that every project has its own slot (see
// projectDataKey/idb above), the correct behavior is for a project to come
// back exactly as it was left, reference photo included: reopening a
// project you were painting over a photo with, and finding the canvas and
// the photo both gone, means re-importing the same photo and redoing all
// your work from scratch, which is exactly what was being reported.
//
// Stored in IndexedDB (see "Project blob storage" above), not localStorage:
// this is the part of a project that can get large (stroke data, including
// embedded bucket-fill/selection PNGs), and localStorage's small quota was
// the actual cause of saves silently failing once a project grew. Never
// throws -- any failure is caught and surfaced via warnSaveFailed() instead
// of being swallowed, which is the whole point of this change.
async function saveProject(){
  if (!activeProjectId) return;
  const hasRef = !!(refImg && refImg.src && refImg.style.display !== 'none');
  const hasAutoPaint = !!(autoPaintOverlay && autoPaintOverlay.src && autoPaintOverlay.style.display !== 'none');
  const data = {
    v: 2,
    strokes, layers, activeLayerId, nextLayerId,
    paperType, medium, variant, color, brushSize,
    activePigmentName,
    canvasSize: canvasSizeSel ? canvasSizeSel.value : undefined,
    ref: hasRef ? { src: refImg.src, opacity: opacityOf(refImg), offsetX: refOffsetX, offsetY: refOffsetY, scaleAdj: refScaleAdj } : null,
    autoPaintResult: hasAutoPaint ? { src: autoPaintOverlay.src, opacity: opacityOf(autoPaintOverlay) } : null,
    traceChecked: (()=>{ const t = document.getElementById('traceChk'); return t ? !!t.checked : false; })(),
  };
  // Strokes can carry transient, non-serializable caches (e.g. a bucket-fill
  // stroke's loaded Image object in _img/_imgReady) -- strip any key starting
  // with '_' so only the real stroke data is persisted. IndexedDB can store
  // structured objects directly, but running it through this same
  // stringify/parse round-trip keeps the stripping logic in one place and
  // keeps the stored shape identical to what it's always been.
  let cleaned;
  try{
    cleaned = JSON.parse(JSON.stringify(data, (k,v)=> (typeof k==='string' && k.startsWith('_')) ? undefined : v));
  }catch(e){ warnSaveFailed(e); return; }
  try{
    await idbSet(activeProjectId, cleaned);
    const p = activeProject();
    if (p) { p.updatedAt = Date.now(); try{ localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects)); }catch(e){ warnSaveFailed(e); } }
    // Once a save lands safely in IndexedDB, drop any legacy localStorage
    // copy for this project (see restoreProject's migration) -- no reason
    // to keep eating the small quota it was the whole problem in the first place.
    try{ localStorage.removeItem(projectDataKey(activeProjectId)); }catch(e){ /* best-effort */ }
    pendingSave = false;
    return;
  }catch(e){
    // IndexedDB itself failed (disk genuinely full, a very restrictive
    // private-browsing mode, etc). Last-resort fallback: strip the heavy
    // embedded dataURLs (bucket-fill/move-select images -- the biggest
    // single thing in here) and try a smaller localStorage save, so at
    // least stroke geometry, layers, and settings survive even if a few
    // fills would need redoing. Only warn if even that fails.
    try{
      const slimStrokes = cleaned.strokes.map(s => { if (s && s.dataUrl){ const {dataUrl, ...rest} = s; return rest; } return s; });
      const slim = { ...cleaned, strokes: slimStrokes, _degraded: true };
      localStorage.setItem(projectDataKey(activeProjectId), JSON.stringify(slim));
      const p = activeProject();
      if (p) { p.updatedAt = Date.now(); try{ localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects)); }catch(e2){} }
      console.warn('[Veridian Q] IndexedDB save failed, fell back to a slimmed-down localStorage save (fills/selections may not restore):', e);
      pendingSave = false;
    }catch(e2){
      warnSaveFailed(e);
    }
  }
}
async function restoreProject(){
  if (!activeProjectId) return;
  let data = await idbGet(activeProjectId);
  if (!data){
    // One-time migration path: this project's data may still be sitting
    // under the old single-origin-quota localStorage key from before this
    // fix. Read it once, and if found, immediately re-save it into
    // IndexedDB so it stops competing for that scarce localStorage space.
    let raw;
    try{ raw = localStorage.getItem(projectDataKey(activeProjectId)); }catch(e){ raw = null; }
    if (raw){
      try{ data = JSON.parse(raw); }catch(e){ data = null; }
      if (data) { idbSet(activeProjectId, data).then(()=>{ try{ localStorage.removeItem(projectDataKey(activeProjectId)); }catch(e){} }).catch(()=>{ /* migration best-effort; legacy copy stays put if this fails */ }); }
    }
  }
  if(!data || !Array.isArray(data.strokes)) return;
  strokes = data.strokes;
  if(Array.isArray(data.layers) && data.layers.length) layers = data.layers;
  if(data.activeLayerId != null) activeLayerId = data.activeLayerId;
  nextLayerId = data.nextLayerId != null ? data.nextLayerId : (Math.max(0, ...layers.map(l=>l.id)) + 1);
  if(data.paperType){ paperType = data.paperType; surfaceSel.value = paperType; updateSurfacePreview(); }
  if(data.medium){ medium = data.medium; variant = data.variant; }
  if(data.color){ color = data.color; colorPicker.value = color; }
  if(data.brushSize){ brushSize = data.brushSize; sizeSlider.value = brushSize; sizeVal.textContent = brushSize; }
  if(data.activePigmentName !== undefined) activePigmentName = data.activePigmentName;
  if(data.canvasSize && canvasSizeSel){ canvasSizeSel.value = data.canvasSize; renderRuler(); }
  // Reference photo and Auto Paint result: restored per-project, same as
  // everything else above -- see the comment on saveProject() for why this
  // changed from "never restore" to "restore, now that it's per-project".
  if (data.ref && data.ref.src){
    refImg.src = data.ref.src;
    refImg.style.display = 'block';
    refImg.style.opacity = data.ref.opacity != null ? data.ref.opacity : 0.5;
    if (refOpacity) { refOpacity.value = Math.round((data.ref.opacity != null ? data.ref.opacity : 0.5) * 100); refOpVal.textContent = refOpacity.value; }
    refOffsetX = data.ref.offsetX || 0;
    refOffsetY = data.ref.offsetY || 0;
    refScaleAdj = data.ref.scaleAdj || 1;
    applyRefTransform();
    const rsSlider = document.getElementById('refScaleSlider'), rsVal = document.getElementById('refScaleVal');
    if (rsSlider) rsSlider.value = Math.round(refScaleAdj*100);
    if (rsVal) rsVal.textContent = Math.round(refScaleAdj*100);
  }
  if (data.autoPaintResult && data.autoPaintResult.src){
    autoPaintOverlay.src = data.autoPaintResult.src;
    autoPaintOverlay.style.display = 'block';
    autoPaintOverlay.style.opacity = data.autoPaintResult.opacity != null ? data.autoPaintResult.opacity : 1;
    if (refOpacity) { refOpacity.value = Math.round((data.autoPaintResult.opacity != null ? data.autoPaintResult.opacity : 1) * 100); refOpVal.textContent = refOpacity.value; }
  }
  if (data.traceChecked != null){
    const t = document.getElementById('traceChk');
    if (t) { t.checked = data.traceChecked; t.disabled = false; }
  }
  renderLayersPanel();
  redrawLiveStrokes();
}
ensureProjectsInitialized();
renderProjectSwitcher();
restoreProject();
window.addEventListener('beforeunload', (e)=>{
  if (!pendingSave) return; // nothing unsaved -- let the tab close/refresh freely
  saveProject(); // fire-and-forget: can't be awaited here, but may still land before actual unload
  // Triggering the browser's native "leave site? changes may not be saved"
  // prompt is the only way to buy the in-flight write above real time to
  // finish -- without this, the tab can close mid-write and the save is
  // lost even though saveProject() was "called".
  e.preventDefault();
  e.returnValue = '';
});
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState==='hidden') saveProject(); });
setInterval(()=>saveProject(), 8000);

// ---------- Explicit, visible Save -- a trustworthy manual action alongside autosave ----------
(function(){
  const addBtn = document.getElementById('addProjectBtn');
  if (!addBtn || !addBtn.parentNode) return;
  const saveBtn = document.createElement('button');
  saveBtn.id = 'manualSaveBtn';
  saveBtn.type = 'button';
  saveBtn.textContent = 'SAVE';
  saveBtn.title = 'Save this project now';
  saveBtn.style.cssText = 'margin-left:6px;padding:6px 10px;background:#1a1a1a;color:#c5a059;border:1px solid #c5a059;border-radius:4px;font:12px system-ui,sans-serif;cursor:pointer;';
  addBtn.parentNode.insertBefore(saveBtn, addBtn.nextSibling);
  let resetTimer = null;
  window._manualSaveProject = async function(){
    clearTimeout(resetTimer);
    saveBtn.textContent = 'SAVING…';
    saveBtn.disabled = true;
    try{
      await saveProject();
      saveBtn.textContent = 'SAVED ✓';
    }catch(e){
      saveBtn.textContent = 'SAVE FAILED';
    }
    resetTimer = setTimeout(()=>{ saveBtn.textContent = 'SAVE'; saveBtn.disabled = false; }, 1500);
  };
  saveBtn.addEventListener('click', ()=> window._manualSaveProject());
})();

// ---------- boot ----------
function bootPaint(){
  drawPaper(pctx);
  refImg.style.opacity = 0.5;
  applyZoom();
}
// Run after the browser has actually committed layout (double rAF),
// and again on window 'load' as a safety net -- avoids reading
// clientWidth/clientHeight as 0 before the flex chain has sized itself.
requestAnimationFrame(()=>requestAnimationFrame(bootPaint));
window.addEventListener('load', bootPaint);

// ---------- Mini monitor: small live preview in the Export panel ----------
(function(){
  const mon = document.getElementById('miniMonitorCv');
  if (!mon) return;
  const mctx = mon.getContext('2d');
  function renderMiniMonitor(){
    try{
      mctx.clearRect(0,0,mon.width,mon.height);
      const pw = paperCv.width, ph = paperCv.height;
      if (!pw || !ph) return;
      const scale = Math.min(mon.width/pw, mon.height/ph);
      const dw = pw*scale, dh = ph*scale, dx=(mon.width-dw)/2, dy=(mon.height-dh)/2;
      mctx.filter = (typeof adjustFilterString === 'function') ? adjustFilterString() : 'none';
      mctx.drawImage(paperCv, dx, dy, dw, dh);
      if (refImg && refImg.style.display !== 'none' && refImg.src && refImg.naturalWidth){
        // Cover-fit against the logical canvas (pw x ph), same as the main
        // export path, plus the artist's own move/scale adjustment -- then
        // mapped into the monitor's own (dx,dy,dw,dh) box and clipped to it,
        // matching #stage's overflow:hidden on screen.
        const iw = refImg.naturalWidth, ih = refImg.naturalHeight;
        const rScale = Math.max(pw/iw, ph/ih) * refScaleAdj;
        const rw = iw*rScale, rh = ih*rScale;
        const rx = (pw-rw)/2 + (refOffsetX/100)*pw, ry = (ph-rh)/2 + (refOffsetY/100)*ph;
        mctx.save();
        mctx.beginPath(); mctx.rect(dx, dy, dw, dh); mctx.clip();
        mctx.globalAlpha = opacityOf(refImg);
        mctx.drawImage(refImg, dx + rx*scale, dy + ry*scale, rw*scale, rh*scale);
        mctx.restore();
        mctx.globalAlpha = 1;
      }
      if (autoPaintOverlay && autoPaintOverlay.style.display !== 'none' && autoPaintOverlay.src && autoPaintOverlay.naturalWidth){
        mctx.globalAlpha = opacityOf(autoPaintOverlay);
        mctx.drawImage(autoPaintOverlay, dx, dy, dw, dh);
        mctx.globalAlpha = 1;
      }
      // NOT mctx.drawImage(cv, ...) -- #cv is rendered on screen with CSS
      // mix-blend-mode:multiply (so strokes visually darken against the
      // paper underneath), but that blending happens only in the browser's
      // on-screen compositor and is never baked into cv's own pixel buffer.
      // Copying cv's raw bitmap here showed strokes in their stark,
      // unblended stamp colors (stark white/yellow) instead of the actual
      // blended look (olive/grey) the main canvas correctly shows -- a
      // cosmetic preview-only bug, not a sign of any stray or leftover
      // stroke data. Re-stamping from the same source `strokes` array that
      // export already uses, with globalCompositeOperation:'multiply' set
      // per-stamp by the stamp functions themselves, keeps this preview a
      // true match for both the live canvas and the exported file.
      mctx.save();
      mctx.translate(dx, dy);
      mctx.scale(scale, scale);
      drawLayeredStrokes(mctx);
      mctx.restore();
      mctx.filter = 'none';
    }catch(e){ /* preview is a convenience, never block the app on it */ }
  }
  setInterval(renderMiniMonitor, 300);
  requestAnimationFrame(()=>requestAnimationFrame(renderMiniMonitor));
})();
