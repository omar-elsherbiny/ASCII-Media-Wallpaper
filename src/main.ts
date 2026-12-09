import { registerMediaListeners } from './media';
import { createInitialState } from './state';
import { createUI } from './ui';

const state = createInitialState();
const ui = createUI();

registerMediaListeners(state, () => ui.render(state));
ui.render(state);
