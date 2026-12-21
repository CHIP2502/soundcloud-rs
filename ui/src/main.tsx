import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { App } from './App';
import { MiniPlayerView } from './components/MiniPlayerView';
import { DynamicIslandView } from './components/DynamicIslandView';

const mode = new URLSearchParams(window.location.search).get('mode');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {mode === 'island' ? (
      <DynamicIslandView />
    ) : mode === 'mini' ? (
      <MiniPlayerView />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
