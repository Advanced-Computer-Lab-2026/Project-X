import React from 'react';
import { Check, X } from 'lucide-react';

export default function Toast({ message, onClose }) {
  if (!message) return null;
  return (
    <div className="toast" role="status">
      <Check size={16}/>
      <span>{message}</span>
      <button aria-label="Dismiss notification" onClick={onClose}><X size={15}/></button>
    </div>
  );
}
