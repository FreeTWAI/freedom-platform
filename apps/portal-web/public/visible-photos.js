(() => {
  const reveal = image => image.previousElementSibling.remove();
  const observer = 'IntersectionObserver' in window && new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      reveal(target);
    }
  }, {rootMargin: '120px 0px'});

  for (const image of document.querySelectorAll('picture[data-defer-photo] > img')) {
    if (observer) observer.observe(image);
    else reveal(image);
  }
})();
