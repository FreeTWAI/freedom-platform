(() => {
  const slots = [...document.querySelectorAll('picture[data-defer-photo]')];
  function reveal(slot) {
    const image = slot.querySelector('img');
    image.previousElementSibling?.remove(); // Older pages have a placeholder source.
    image.loading = 'eager';
    return image;
  }
  if (!('IntersectionObserver' in window)) return slots.forEach(reveal);

  function observe(margin) {
    const observer = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        reveal(target);
      }
    }, {rootMargin: `${margin}px 0px`});
    for (const slot of slots) if (slot.querySelector('source, img[loading="lazy"]')) observer.observe(slot);
    return observer;
  }

  // Promoting lazy images can start a request without delaying window.load.
  const initial = 120;
  const nearby = slots.filter(slot => {
    const {top, bottom} = slot.getBoundingClientRect();
    return top <= innerHeight + initial && bottom >= -initial;
  }).map(reveal);

  const observer = observe(initial);
  document.documentElement.classList.add('observing-photos');
  window.addEventListener('load', async () => {
    await Promise.allSettled(nearby.map(image => image.decode()));
    observer.disconnect();
    observe(1250);
  }, {once: true});
  window.addEventListener('beforeprint', () => {
    // Print CSS already exposes the images. Let the printer wait for native
    // lazy loads before promoting any remaining slots on the next frame.
    requestAnimationFrame(() => slots.forEach(reveal));
  });
})();
