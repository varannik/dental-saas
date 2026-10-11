/**
 * Lumina, the assistant's face (ADR 0009). This page runs Spline's player in isolation: it is
 * the only page allowed the player and the eval it needs, it may contact no other server, and
 * the app talks to it only by messages from its own origin. The scene file is licensed and not
 * in git; without it, the page tells the app to show its fallback.
 */

const MESSAGE = 'dental-assistant';
const SCENE = './lumina.splinecode';
const BACKGROUND = '#1d1b5e';
/** The scene's own buttons switch the faces; they stay hidden and are triggered from here. */
const BUTTONS = {
  normal: 'Normal Button',
  happy: 'Happy Button',
  love: 'Love Button',
  error: 'Error Button',
};
/** Everything in the scene except Lumina herself. */
const HIDDEN = ['Scroll to see options', "Hey there! I'm Lumina", 'Buttons', 'Backdrop', 'Intro'];
/** Centres Lumina in a square, filling about 70% of it (measured on the scene). */
const FRAMING = { zoom: 2.2, camera: { x: -80, y: 50 }, scale: 1.6, offset: { x: -10, y: 6 } };

// The scene's text (hidden here) asks Google Fonts for its typeface. Nothing may leave this
// frame, so those requests are answered locally with "not found" instead of being sent.
const fetchOriginal = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (new URL(url, location.href).origin !== location.origin) {
    return Promise.resolve(new Response(null, { status: 404 }));
  }
  return fetchOriginal(input, init);
};

const tell = (message) =>
  window.parent.postMessage({ source: MESSAGE, ...message }, location.origin);
const norm = (name) => (name || '').replace(/\s+/g, ' ').trim();

function webglAvailable() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

async function start() {
  if (!webglAvailable()) return tell({ type: 'unavailable', reason: 'webgl' });
  const scene = await fetch(SCENE, { method: 'HEAD' }).catch(() => null);
  if (!scene || !scene.ok) return tell({ type: 'unavailable', reason: 'scene' });

  const { Application } = await import('./runtime/runtime.js');
  const app = new Application(document.getElementById('lumina'));
  await app.load(SCENE);

  const objects = app.getAllObjects();
  const named = (name) => objects.filter((object) => norm(object.name) === name);
  for (const name of HIDDEN) for (const object of named(name)) object.visible = false;
  app.setBackgroundColor(BACKGROUND);

  const camera = named('Camera')[0];
  if (camera) {
    camera.position.x += FRAMING.camera.x;
    camera.position.y += FRAMING.camera.y;
  }
  app.setZoom(FRAMING.zoom);
  const assistant = named('AI assistant')[0];
  if (assistant) {
    assistant.scale.x *= FRAMING.scale;
    assistant.scale.y *= FRAMING.scale;
    assistant.scale.z *= FRAMING.scale;
    assistant.position.x += FRAMING.offset.x;
    assistant.position.y += FRAMING.offset.y;
  }

  // Scene names carry stray spaces ("Error  Button"); events need the exact name.
  const buttons = Object.fromEntries(
    Object.entries(BUTTONS).map(([mood, name]) => [mood, named(name)[0]?.name])
  );
  let current = null;
  const show = (mood) => {
    const button = buttons[mood];
    if (!button || mood === current) return;
    current = mood;
    app.emitEvent('mouseUp', button);
  };
  show('normal');

  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    const data = event.data;
    if (data?.source !== MESSAGE) return;
    if (data.type === 'mood' && data.mood in BUTTONS) show(data.mood);
  });

  // Nothing to draw while nobody can see it: save the GPU and the battery.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) app.stop();
    else app.play();
  });

  tell({ type: 'ready' });
}

start().catch(() => tell({ type: 'unavailable', reason: 'error' }));
