import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// No StrictMode: its dev double-mount built the WebGL context and fetched the map twice per load.
ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
