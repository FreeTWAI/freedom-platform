(() => {
  const images = [...document.querySelectorAll('picture[data-defer-photo] > img')];
  const reveal = image => image.previousElementSibling?.remove();
  if (!('IntersectionObserver' in window)) return images.forEach(reveal);

  function observe(margin) {
    const observer = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        reveal(target);
      }
    }, {rootMargin: `${margin}px 0px`});
    for (const image of images) if (image.previousElementSibling) observer.observe(image);
    return observer;
  }

  // The first observer callback can arrive after load. Start nearby photos now
  // so they hold load open before we widen the margin.
  const initial = 120;
  images.filter(image => {
    const {top, bottom} = image.getBoundingClientRect();
    return top <= innerHeight + initial && bottom >= -initial;
  }).forEach(reveal);

  const observer = observe(initial);
  window.addEventListener('load', () => {
    observer.disconnect();
    observe(1250);
  }, {once: true});
})();
