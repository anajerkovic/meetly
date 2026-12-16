// Progressive enhancement: without JavaScript the link can still be selected and copied by hand.
for (const button of document.querySelectorAll('[data-copy-target]')) {
  const container = button.closest('.invite-link');
  const input = container.querySelector(button.dataset.copyTarget);
  const status = container.nextElementSibling;

  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      status.textContent = 'Link copied';
    } catch {
      input.select();
      status.textContent = 'Press Ctrl+C (or Cmd+C) to copy';
    }
  });
}
