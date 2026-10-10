import React from 'react';

export default function Footer() {
  return (
    <footer className="portal-footer">
      <span>PROJECT-X <i>·</i> GERMAN UNIVERSITY IN CAIRO</span>
      <span>Student journeys, thoughtfully managed.</span>
      <button onClick={() => alert('Help desk · Academic Services')}>Help desk</button>
    </footer>
  );
}
