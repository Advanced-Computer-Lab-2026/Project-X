import React from 'react';
import { ArrowRight } from 'lucide-react';

export default function OverviewPage({ students, activeCount, advisingCount, setSection }) {
  return (
    <>
      <section className="overview-welcome">
        <div>
          <div className="eyebrow">WELCOME TO THE REGISTRY</div>
          <h2>Good morning, Hicham.</h2>
          <p>Choose Students or Advisors to manage the records in your module.</p>
        </div>
        <button className="btn-primary" onClick={() => setSection('Students')}>Open student directory <ArrowRight size={15}/></button>
      </section>
    </>
  );
}
