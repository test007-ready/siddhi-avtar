import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

window.addEventListener('unhandledrejection', (e) => {
  console.error('[Rahu] unhandled rejection', e.reason);
  e.preventDefault();
});
window.addEventListener('error', (e) => {
  console.error('[Rahu] uncaught error', e.error ?? e.message);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);