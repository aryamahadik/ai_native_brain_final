import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './styles/app.css'

// restore theme before paint
const t = localStorage.getItem('admin_theme')
if (t) document.documentElement.setAttribute('data-theme', t)

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
