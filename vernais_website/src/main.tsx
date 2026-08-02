import { createRoot } from 'react-dom/client';
import { BrowserRouter } from '@/lib/router';
import App from './app/App';
import './styles/tokens.css';
import './styles/placeholders.css';
import './styles/motion.css';

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
