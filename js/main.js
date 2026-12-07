// Videos: keep the hero responsive; request the second video only near page 8.
(function manageVideos() {
  const hero = document.querySelector('#page1 video');
  const dtt = document.querySelector('#page8 video');
  const videos = [hero, dtt].filter(Boolean);
  const visible = new Set();
  function prepare(video) {
    if (!video.hasAttribute('src') && video.dataset.src) {
      video.preload = 'auto';
      video.src = video.dataset.src;
    }
  }
  function play(video) {
    prepare(video);
    if (!document.hidden) video.play().catch(() => {});
  }
  if ('IntersectionObserver' in window) {
    const preloader = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        prepare(entry.target);
        preloader.unobserve(entry.target);
      }
    }, { rootMargin: '100% 0px' });
    if (dtt) preloader.observe(dtt);
    const playback = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const video = entry.target;
        if (entry.isIntersecting) { visible.add(video); play(video); }
        else { visible.delete(video); video.pause(); }
      }
    });
    videos.forEach(video => playback.observe(video));
  } else {
    videos.forEach(video => { visible.add(video); play(video); });
  }
  document.addEventListener('visibilitychange', () => {
    videos.forEach(video => {
      if (document.hidden || !visible.has(video)) video.pause();
      else play(video);
    });
  });
})();

// Featured logos: retain the original rightward loop, but only animate on screen.
(function featuredMarquee() {
  const wrap = document.querySelector('.mg-featured-reel-wrap');
  if (!wrap) return;
  const items = wrap.querySelector('.items');
  if (!items) return;
  const clone = items.cloneNode(true);
  clone.setAttribute('aria-hidden', 'true');
  wrap.appendChild(clone);
  let period = 0;
  let offset = 0;
  let previous = 0;
  let raf = 0;
  let inView = false;

  function measure() {
    const width = items.getBoundingClientRect().width;
    if (width > 0 && Math.abs(width - period) > 0.5) {
      period = width;
      wrap.style.width = `${period * 2}px`;
      offset %= period;
    }
  }
  function animate(time) {
    raf = 0;
    if (!inView || document.hidden) return;
    if (period > 0) {
      if (previous) offset = (offset + Math.min(50, time - previous) * 0.06) % period;
      wrap.style.transform = `translate3d(${offset}px,0,0)`;
    }
    previous = time;
    raf = requestAnimationFrame(animate);
  }
  function sync() {
    if (inView && !document.hidden) {
      if (!raf) { previous = 0; measure(); raf = requestAnimationFrame(animate); }
    } else if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      previous = 0;
    }
  }
  measure();
  if ('ResizeObserver' in window) new ResizeObserver(measure).observe(items);
  window.addEventListener('resize', measure, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  items.querySelectorAll('img').forEach(img => img.addEventListener('load', measure));
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      inView = entries[0].isIntersecting;
      sync();
    }).observe(document.querySelector('#page13'));
  } else { inView = true; sync(); }
  document.addEventListener('visibilitychange', sync);
})();
