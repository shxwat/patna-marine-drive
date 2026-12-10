// The loading screen: a progress bar that only ever moves forward, and the failure panel.

// Returns progress(fraction, label): the bar fills to `fraction` (0..1) and shows `label` as the stage.
export function createLoadingBar() {
  const ui = { fill: document.getElementById('loadFill'), stage: document.getElementById('loadStage'), value: 0 };
  return function loadProgress(fraction, label) {
    if (fraction < ui.value) return;
    ui.value = Math.max(ui.value, Math.min(1, fraction));
    if (ui.fill?.isConnected) ui.fill.style.transform = `scaleX(${ui.value.toFixed(3)})`;
    const percent = document.getElementById('loadPercent');
    if (percent) percent.textContent = Math.round(ui.value * 100) + '%';
    if (label && ui.stage?.isConnected && ui.stage.textContent !== label) ui.stage.textContent = label;
  };
}

// Startup could not finish. The page shell (index.html) shows the message: a download problem, an
// unsupported GPU, or a crash; without the shell, the loading panel offers a retry. Always rethrows.
export function startupFailed(error, kind) {
  if (window.__gpFatal) {
    window.__gpFatal(error, typeof kind === 'string' ? kind : /fetch|load|network|import|404|decod/i.test(String(error?.message ?? error)) ? 'load' : 'crash');
    throw error;
  }
  const loading = document.getElementById('loading');
  if (loading) {
    loading.dataset.failed = 'true';
    const panel = document.createElement('div');
    const message = document.createElement('p'), retry = document.createElement('button');
    message.textContent = 'Couldn\u2019t load Patna Simulation.';
    retry.type = 'button'; retry.textContent = 'Retry';
    retry.addEventListener('click', () => location.reload(), { once: true });
    panel.append(message, retry); loading.replaceChildren(panel);
  }
  throw error;
}
