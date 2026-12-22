// Regelvideoen for elevene. Brukes av lærersiden og tavla. Alt med data-video åpner den.
window.ImposterVideo = (() => {
  'use strict';

  const { t } = window.ImposterI18n;
  const { icon } = window.ImposterIcons;
  const FILE = '/video/regler.mp4';
  let dialog = null;
  let video = null;

  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'video-box';
    dialog.setAttribute('aria-label', t('Rules video'));
    dialog.innerHTML = `<button type="button" class="video-close" aria-label="${t('Close the video')}">${icon('x')}</button>
      <video controls playsinline preload="none" poster="/video/regler.webp" lang="nb"></video>
      <p class="video-error" role="alert" hidden>${t('The video could not be played here.')} <a href="${FILE}" target="_blank" rel="noopener">${t('Open the video file')}</a></p>`;
    video = dialog.querySelector('video');
    video.src = FILE;
    video.addEventListener('error', () => { dialog.querySelector('.video-error').hidden = false; });
    video.addEventListener('ended', close);
    dialog.querySelector('.video-close').addEventListener('click', close);
    // Også når den lukkes med Escape
    dialog.addEventListener('close', () => {
      video.pause();
      window.ImposterSound.hush(false);
    });
    document.body.append(dialog);
  }

  function open() {
    if (!dialog) build();
    if (dialog.open) return;
    dialog.querySelector('.video-error').hidden = true;
    if (video.error) video.load();
    video.currentTime = 0;
    window.ImposterSound.hush(true);
    dialog.showModal();
    video.play().catch(() => { /* læreren kan trykke på play */ });
  }

  function close() {
    if (!dialog || !dialog.open) return;
    // Er selve videoen i fullskjerm, må den ut derfra først.
    if (document.fullscreenElement === video) document.exitFullscreen().catch(() => {});
    dialog.close();
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-video]')) open();
  });

  return { open, close };
})();
