import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/global.css';
import './styles/enhancements.css';
import './styles/brandzy-2.css';
import './styles/home-v3.css';
import './styles/magazine.css';
import './styles/intro.css';

import App from './App';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element not found');

// The auto-height iframe embed has no internal scroll, so the pinned hero
// stage would feed back into the reported height. Mark it and use the
// static final hero composition instead.
if (window.parent !== window) {
  document.documentElement.classList.add('is-embedded');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
