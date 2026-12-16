import { createRoot } from 'react-dom/client';
import './theme.css';
import { App } from './App';

// The whole date field opens the calendar, not just the little icon.
document.addEventListener('click', (e) => {
  const t = e.target as HTMLInputElement;
  if (t?.tagName === 'INPUT' && (t.type === 'date' || t.type === 'datetime-local')) { try { t.showPicker(); } catch { /* older browsers */ } }
});

createRoot(document.getElementById('root')!).render(<App />);
