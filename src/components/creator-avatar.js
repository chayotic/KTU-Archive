export function mountCreatorAvatars() {
  document.querySelectorAll('[data-creator-avatar]').forEach((shape) => {
    const image = shape.querySelector('img');

    if (!image) return;

    function reveal() {
      shape.classList.remove('is-avatar-loading');
    }

    shape.classList.add('is-avatar-loading');

    if (image.complete && image.naturalWidth > 0) {
      reveal();
      return;
    }

    image.addEventListener('load', reveal, { once: true });
    image.addEventListener('error', reveal, { once: true });
  });
}
