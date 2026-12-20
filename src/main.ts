import { registerAudioListener } from './audio';
import { registerMediaListeners } from './media';
import { createInitialState } from './state';
import { createUI } from './ui';

const state = createInitialState();
const ui = createUI();

registerMediaListeners(state, () => ui.render(state));
registerAudioListener((bins) => ui.onAudio(bins));
ui.render(state);
