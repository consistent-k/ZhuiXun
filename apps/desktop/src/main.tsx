import { LucideProvider } from 'lucide-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from '@/App';

import './index.css';

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <LucideProvider size="1em">
            <App />
        </LucideProvider>
    </StrictMode>
);
