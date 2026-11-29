// heap's website is the app's home screen (owner, 29 Nov): one address, /heap/. The approved home page design
// (site.html) goes into a shadow root, so its styles and the app's can't touch each other, and the lobby
// (the app's scrolling layer) is what scrolls it. Its Start a heap and Join with a code run the app's own
// Start and Join in place. Try a demo opens demo mode. The 3D scenes live in frames; each exposes renderAt(t) once it's ready.
const clamp01 = (x) => Math.min(1, Math.max(0, x));

export async function mountSite({ host, scroller, start, join, demo }) {
  const res = await fetch('site.html');
  if (!res.ok) throw new Error('site.html ' + res.status);
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style'); style.textContent = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  root.append(style, ...[...doc.body.childNodes].map((n) => document.importNode(n, true)));
  const $ = (id) => root.getElementById(id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // links: Start and Join run the app; the others scroll to their section on this page
  root.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]'); if (!a) return;
    e.preventDefault();
    const act = a.dataset.act;
    if (act === 'start') start(); else if (act === 'join') join();
    else if (act === 'demo') demo();
    else { const id = a.getAttribute('href').slice(1), to = id === 'top' ? null : $(id); if (to) to.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); else scroller.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' }); if (id === 'main') { const m = $('main'); m.setAttribute('tabindex', '-1'); m.focus({ preventScroll: true }); } }
  });

  // nav: line under it once scrolled; phone menu; highlight the section on screen
  const nav = $('nav'), menu = $('menu');
  const onScrollNav = () => nav.classList.toggle('scrolled', scroller.scrollTop > 4);
  scroller.addEventListener('scroll', onScrollNav, { passive: true }); onScrollNav();
  menu.addEventListener('click', () => { const open = nav.classList.toggle('open'); menu.setAttribute('aria-expanded', open); });
  nav.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => { nav.classList.remove('open'); menu.setAttribute('aria-expanded', false); }));
  const links = [...nav.querySelectorAll('ul a')], secs = links.map((a) => $(a.getAttribute('href').slice(1)));
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((a, i) => a.setAttribute('aria-current', secs[i] === e.target)); }), { rootMargin: '-45% 0px -50% 0px' });
  secs.forEach((s) => s && io.observe(s));

  const scene = (id) => { const f = $(id); return new Promise((res) => { const check = () => { const w = f.contentWindow; if (w && w.ready && w.renderAt) res(w); else setTimeout(check, 50); }; f.addEventListener('load', check); check(); }); };
  // how far through a tall track the page has scrolled (0..1)
  const progress = (track) => { const r = track.getBoundingClientRect(), span = r.height - innerHeight; return span > 0 ? clamp01(-r.top / span) : 0; };
  // nothing draws while the home screen is away (in a heap, or the tab hidden). In a heap the frames are emptied,
  // so their WebGL goes too, and loaded again on the way back home (Qodo on #182)
  const away = () => !!host.closest('[hidden]') || scroller.hidden;
  const frames = [...root.querySelectorAll('iframe.scene')];
  frames.forEach((f) => { f.dataset.src = f.getAttribute('src'); });
  let gen = 0, asleep = false;
  function sleep() { if (asleep) return; asleep = true; gen++; frames.forEach((f) => { f.src = 'about:blank'; }); }
  function wake() { if (!asleep) return; asleep = false; gen++; frames.forEach((f) => { f.src = f.dataset.src; }); play(gen); }
  new MutationObserver(() => (away() ? sleep() : wake())).observe(scroller, { attributes: true, attributeFilter: ['hidden'], subtree: true });   // the lobby, or its home screen, shown or hidden

  const HERO_REST = 8.0, heroEl = $('hero'); let heroOn = true;
  new IntersectionObserver(([e]) => { heroOn = e.isIntersecting; }).observe(heroEl);
  const howTrack = $('howtrack'), steps = [...root.querySelectorAll('#steps li')], prog = $('prog');
  const endTrack = $('endtrack'), END_T = 5.3;
  function play(g) {
    // hero: the stack spreads into a joined heap once, then photos keep moving between the screens (paused while off screen)
    scene('hero').then((w) => { if (g !== gen) return; if (reduce) return w.renderAt(HERO_REST); let t = 0, last = performance.now() + 250;
      (function tick(now) { if (g !== gen) return;   // put to sleep: this loop ends
        const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = Math.max(last, now); if (heroOn && !document.hidden) { t += dt; w.renderAt(t); } requestAnimationFrame(tick); })(last); });
    // how it works: scroll plays the story, gently smoothed; the matching step lights up
    // sign-off: scroll spells the word (drop in, join, letters, the a gets a tap), stopping before it takes itself apart
    Promise.all([scene('howscene'), scene('endscene')]).then(([how, end]) => {
      if (g !== gen) return;
      if (reduce) { how.renderAt(5); end.renderAt(END_T); steps.forEach((li) => li.classList.add('on')); return; }
      let ch = 0, ce = 0, last = performance.now(), lh = -1, le = -1;
      (function tick(now) { if (g !== gen) return;   // put to sleep: this loop ends
        const dt = Math.min(0.05, (now - last) / 1000); last = now; const k = 1 - Math.exp(-dt * 5);
        if (!document.hidden) {
          ch += (progress(howTrack) - ch) * k; ce += (progress(endTrack) - ce) * k;
          if (Math.abs(ch - lh) > 1e-4) { lh = ch; how.renderAt(ch * (how.LOOP - 0.05)); let on = 0; steps.forEach((li, i) => { if (ch >= +li.dataset.at) on = i; }); steps.forEach((li, i) => li.classList.toggle('on', i === on)); prog.style.width = (ch * 100).toFixed(1) + '%'; }
          if (Math.abs(ce - le) > 1e-4) { le = ce; end.renderAt(ce * END_T); }
        }
        requestAnimationFrame(tick); })(last);
    });
  }
  if (away()) sleep(); else play(gen);
  return root;
}
