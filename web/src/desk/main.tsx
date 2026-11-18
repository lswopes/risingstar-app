import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import './desk.css';
import { Desk } from './Desk';

createRoot(document.getElementById('root')!).render(<StrictMode><Desk /></StrictMode>);
