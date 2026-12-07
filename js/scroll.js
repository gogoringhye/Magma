// Shared, bounded image loader for scroll-scrubbed canvas sequences.
// Only sequences close to the current scroll position request frames.
const frameSequences = [];
const MAX_FRAME_REQUESTS = 5;
let frameRequests = 0;
let frameTick = 0;
let heroReady = false;

function scheduleFrameWork() {
  if (!frameTick) frameTick = requestAnimationFrame(updateFrameSequences);
}

function releaseFrame(image) {
  if (image && typeof image.close === 'function') image.close();
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

async function loadFrame(sequence, index) {
  const url = sequence.urls[index];
  if (typeof createImageBitmap !== 'function' || location.protocol === 'file:') {
    return loadImageElement(url);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Frame HTTP ${response.status}: ${url}`);
  const blob = await response.blob();
  const ratio = Math.min(1, Math.max(sequence.canvas.width / sequence.sourceWidth,
    sequence.canvas.height / sequence.sourceHeight));
  // Avoid holding full-size decoded 3D frames on small screens.
  try {
    return await createImageBitmap(blob, {
      resizeWidth: Math.max(1, Math.round(sequence.sourceWidth * ratio)),
      resizeHeight: Math.max(1, Math.round(sequence.sourceHeight * ratio)),
      resizeQuality: 'high'
    });
  } catch (error) {
    try { return await createImageBitmap(blob); }
    catch (_) {
      const objectURL = URL.createObjectURL(blob);
      try { return await loadImageElement(objectURL); }
      finally { URL.revokeObjectURL(objectURL); }
    }
  }
}

function updateFrameSequences() {
  frameTick = 0;
  const height = window.innerHeight || 1;
  const candidates = [];
  for (const s of frameSequences) {
    if (!s.trigger || !Number.isFinite(s.trigger.start) || !Number.isFinite(s.trigger.end)) continue;
    const y = s.trigger.scroll();
    const distance = y < s.trigger.start ? s.trigger.start - y : Math.max(0, y - s.trigger.end);
    s.near = distance <= (y < s.trigger.start ? 1.35 : 0.6) * height;
    const target = Math.max(0, Math.min(s.urls.length - 1, Math.round(s.state.frame)));
    if (!s.near) {
      for (const image of s.cache.values()) releaseFrame(image);
      s.cache.clear();
      s.wanted.clear();
      continue;
    }
    // Start with the requested frame, then neighbours in the scroll direction,
    // then sparse keyframes so fast scrolls still have a useful fallback.
    const order = [];
    const seen = new Set();
    const add = index => {
      if (index >= 0 && index < s.urls.length && !seen.has(index)) {
        seen.add(index);
        order.push(index);
      }
    };
    const direction = s.direction;
    add(target);
    for (let n = 1; n <= 4; n++) { add(target + n * direction); add(target - n * direction); }
    add(0); add(s.urls.length - 1);
    const stride = Math.max(6, Math.ceil(s.urls.length / 10));
    for (let n = stride; n < s.urls.length - 1; n += stride) add(n);
    for (let n = 5; n <= 13; n++) { add(target + n * direction); add(target - n * direction); }
    const limit = !heroReady && y < height * 0.25 ? 3 : (distance > 0 ? 18 : 30);
    const requested = order.slice(0, limit);
    s.wanted = new Set(requested);
    // Keep the last drawn frame plus requested frames, and release old bitmaps.
    for (const [index, image] of s.cache) {
      if (!s.wanted.has(index) && index !== s.lastDrawn) {
        releaseFrame(image);
        s.cache.delete(index);
      }
    }
    s.render();
    for (let rank = 0; rank < requested.length; rank++) {
      const index = requested[rank];
      if (s.cache.has(index) || s.pending.has(index) || s.failed.has(index)) continue;
      candidates.push({ s, index, priority: rank + distance / height * 10 });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  for (const { s, index } of candidates) {
    if (frameRequests >= MAX_FRAME_REQUESTS) break;
    frameRequests++;
    s.pending.add(index);
    loadFrame(s, index).then(image => {
      if (s.near && s.wanted.has(index)) s.cache.set(index, image);
      else releaseFrame(image);
    }).catch(error => {
      // Missing/unavailable files must never halt ScrollTrigger or canvas drawing.
      s.failed.add(index);
      console.warn('Canvas frame unavailable:', s.urls[index], error);
    }).finally(() => {
      s.pending.delete(index);
      frameRequests--;
      scheduleFrameWork();
    });
  }
}

function createFrameSequence(options) {
  const canvas = document.querySelector(options.canvas);
  const context = canvas.getContext('2d');
  if (!context) return;
  const s = {
    ...options, canvas, context, state: { frame: 0 }, cache: new Map(),
    pending: new Set(), failed: new Set(), wanted: new Set(), near: false,
    lastDrawn: -1, previousTarget: 0, direction: 1
  };
  s.render = function () {
    const target = Math.max(0, Math.min(s.urls.length - 1, Math.round(s.state.frame)));
    let closest = -1;
    let distance = Infinity;
    for (const index of s.cache.keys()) {
      const delta = Math.abs(index - target);
      if (delta < distance) { closest = index; distance = delta; }
    }
    if (closest < 0 || closest === s.lastDrawn) return;
    if (s.lastDrawn >= 0 && Math.abs(s.lastDrawn - target) < distance) return;
    const image = s.cache.get(closest);
    const w = image.width, h = image.height;
    if (!w || !h) return;
    const scale = Math.max(canvas.width / w, canvas.height / h);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, (canvas.width - w * scale) / 2,
      (canvas.height - h * scale) / 2, w * scale, h * scale);
    s.lastDrawn = closest;
  };
  s.resize = function () {
    const width = Math.max(1, Math.round(window.innerWidth / (options.small ? 5 : 1)));
    const height = Math.max(1, Math.round(window.innerHeight / (options.small ? 3.5 : 1)));
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    s.lastDrawn = -1;
    s.render();
  };
  s.resize();
  const tween = gsap.to(s.state, {
    frame: s.urls.length - 1,
    snap: 'frame', ease: 'none',
    scrollTrigger: {
      trigger: options.trigger, start: 'top top', end: options.end,
      scroller: '#main', scrub: options.scrub
    },
    onUpdate: () => {
      const target = Math.round(s.state.frame);
      if (target !== s.previousTarget) s.direction = target > s.previousTarget ? 1 : -1;
      s.previousTarget = target;
      scheduleFrameWork();
    }
  });
  s.trigger = tween.scrollTrigger;
  ScrollTrigger.create({ trigger: options.trigger, pin: true, scroller: '#main',
    start: 'top top', end: options.end });
  frameSequences.push(s);
  scheduleFrameWork();
}

function startFrameScheduler() {
  const hero = document.querySelector('#page1 video');
  const ready = () => { heroReady = true; scheduleFrameWork(); };
  if (hero && hero.readyState < 2) {
    hero.addEventListener('loadeddata', ready, { once: true });
    hero.addEventListener('error', ready, { once: true });
    setTimeout(ready, 1200);
  } else ready();
  window.addEventListener('scroll', scheduleFrameWork, { passive: true });
  ScrollTrigger.addEventListener('refresh', scheduleFrameWork);
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      for (const s of frameSequences) s.resize();
      scheduleFrameWork();
    }, 100);
  }, { passive: true });
}

function loco() {
  gsap.registerPlugin(ScrollTrigger);

  const locoScroll = new LocomotiveScroll({
    el: document.querySelector("#main"),
    smooth: true
  });

  locoScroll.on("scroll", () => {
    ScrollTrigger.update();
    scheduleFrameWork();
  });

  ScrollTrigger.scrollerProxy("#main", {
    scrollTop(value) {
      return arguments.length ? locoScroll.scrollTo(value, { duration: 0, disableLerp: true }) : locoScroll.scroll.instance.scroll.y;
    },
    getBoundingClientRect() {
      return {
        top: 0,
        left: 0,
        width: window.innerWidth,
        height: window.innerHeight
      };
    },

    pinType: document.querySelector("#main").style.transform ? "transform" : "fixed"
  });

  ScrollTrigger.addEventListener("refresh", () => locoScroll.update());

  ScrollTrigger.refresh();
}
loco()
startFrameScheduler();
//---------------------------------------------



//page2
let clutter = "";

//.textContent --> 텍스트 콘텐츠를 가져옴
let page2_h2 = document.querySelector('#page2>h2').textContent.split("");
page2_h2.forEach((dets) => {
  clutter += `<span>${dets}</span>`;
})
document.querySelector('#page2>h2').innerHTML = clutter;

gsap.to("#page2>h2>span", {
  scrollTrigger: {
    trigger: "#page2>h2>span",
    start: "top bottom",
    end: "bottom top",
    scroller: "#main",
    scrub: .5,
  },
  stagger: 0.2,
  color: "#fff"
})

gsap.to("#page2>.background", {
  scrollTrigger: {
    trigger: "#page2",
    start: "top top",
    end: "bottom bottom",
    scroller: "#main",
    scrub: true,
  },
  opacity: 0
})

//page3
createFrameSequence({
  canvas: '#page3>canvas', trigger: '#page3',
  urls: Array.from({ length: 66 }, (_, i) => `./img/frames${String(7 + i * 3).padStart(5, '0')}.webp`),
  sourceWidth: 1920, sourceHeight: 1088, end: '250% top', scrub: 0.5
});

// page4
let clutter2 = "";
let page4_h2 = document.querySelector('#page4>h2').textContent.split("");
page4_h2.forEach((dets) => {
  clutter2 += `<span>${dets}</span>`;
})
document.querySelector('#page4>h2').innerHTML = clutter2;

gsap.to("#page4>h2>span", {
  scrollTrigger: {
    trigger: "#page4>h2>span",
    start: "top bottom",
    end: "bottom top",
    scroller: "#main",
    scrub: .5,
  },
  stagger: 0.2,
  color: "#fff"
})

gsap.to("#page4>.background", {
  scrollTrigger: {
    trigger: "#page4",
    start: "top top",
    end: "bottom bottom",
    scroller: "#main",
    scrub: true,
  },
  opacity: 0
})

//page5
createFrameSequence({
  canvas: '#page5>canvas', trigger: '#page5',
  urls: Array.from({ length: 54 }, (_, i) => `./img/bridges${String(4 + i * 3).padStart(5, '0')}.webp`),
  sourceWidth: 1920, sourceHeight: 1088, end: '250% top', scrub: 0.5
});

//page6
let clutter3 = "";
let page6_h2 = document.querySelector('#page6>h2').textContent.split("");
page6_h2.forEach((dets) => {
  clutter3 += `<span>${dets}</span>`;
})
document.querySelector('#page6>h2').innerHTML = clutter3;

gsap.to("#page6>h2>span", {
  scrollTrigger: {
    trigger: "#page6>h2>span",
    start: "top bottom",
    end: "bottom top",
    scroller: "#main",
    scrub: .5,
  },
  stagger: 0.2,
  color: "#fff"
})

//page7
createFrameSequence({
  canvas: '#page7>canvas', trigger: '#page7',
  urls: Array.from({ length: 136 }, (_, i) => i + 1).filter(n => n !== 104).map(n => `./img/lore/${n}.webp`),
  sourceWidth: 1600, sourceHeight: 900, end: '250% top', scrub: 0.5
});

gsap.to("#page7", {
  scrollTrigger: {
    trigger: `#page7`,
    start: `top top`,
    end: `bottom 40%`,
    scroller: `#main`,
    scrub: true
  },
  opacity: 1
})
gsap.to(".page7-cir", {
  scrollTrigger: {
    trigger: `.page7-cir`,
    start: `top center`,
    end: `bottom 40%`,
    scroller: `#main`,
    scrub: 0.5
  },
  scale: 1.5
})
gsap.to(".page7-cir", {
  scrollTrigger: {
    trigger: `.page7-cir`,
    start: `bottom 20%`,
    end: `bottom top`,
    scroller: `#main`,
    scrub: 1
  },
  opacity: 0
})

gsap.to(".page7-cir-inner", {
  scrollTrigger: {
    trigger: `.page7-cir-inner`,
    start: `top center`,
    end: `bottom 40%`,
    scroller: `#main`,
    scrub: true
  },
  backgroundColor: `#0a3bce91`,
})

//page8
gsap.to("#page8", {
  scrollTrigger: {
    trigger: "#page8",
    start: "top top",
    end: "+=300% top",
    scroller: "#main",
    pin: true
  },

})

let clutter4 = "";

document.querySelector("#page8 h2").textContent.split("").forEach(function (dets) {
  clutter4 += `<span>${dets}</span>`

})
document.querySelector("#page8 h2").innerHTML = clutter4;

gsap.fromTo("#page8 h2>span", {
  y: '100%',
  rotate: 30
}, {
  scrollTrigger: {
    trigger: '#page8 h2>span',
    start: 'top 80%',
    end: 'bottom center',
    scroller: "#main",
    scrub: 0.8
  },
  stagger: 0.2,
  rotate: 0,
  y: 0
})

const dttScale = gsap.to("#page8 video", { scale: 1, paused: true });

gsap.fromTo('.page8-inner', {
  opacity: 0
}, {
  scrollTrigger: {
    trigger: '.page8-inner',
    start: 'top top',
    end: '+=50% top',
    scroller: "#main",
    scrub: 1,
  },
  opacity: 1,
  onComplete: () => {
    dttScale.play();
  }
})

//page11
createFrameSequence({
  canvas: '#page11 canvas', trigger: '#page11 .mg-roadmap-right',
  urls: Array.from({ length: 75 }, (_, i) => i + 1).map(n => `./img/roadmap/${n}.webp`),
  sourceWidth: 750, sourceHeight: 750, end: 'bottom 80%', scrub: 0.2, small: true
});

//sticky영역의 left
let mgi = document.querySelectorAll('.mg-roadmap-item');

mgi.forEach((item) => {
  let item_count = item.querySelector('.mg-roadmap-count');
  let item_title = item.querySelector('.mg-roadmap-title');
  let item_text = item.querySelector('.mg-roadmap-text');
  gsap.fromTo([item_count, item_title, item_text], {
    opacity: 0
  }, {
    scrollTrigger: {
      trigger: item,
      start: "top center",
      end: "bottom center",
      scrub: 0.5,
      scroller: "#main"
    },
    opacity: 1,
    stagger: 0.2
  })
})

//전체 background
gsap.fromTo("#main", {
  backgroundColor: "#093dcc"
}, {
  scrollTrigger: {
    trigger: "#page9",
    start: "top top",
    end: "bottom center",
    scroller: "#main",
    scrube: true,
  },
  backgroundColor: "#03268e"
})

// Recalculate all pin positions once after fonts and initial layout settle.
ScrollTrigger.refresh();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => ScrollTrigger.refresh());
