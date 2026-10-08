// Same formatting as the student directory in App.jsx, so both tables read alike.
export const initials = (name) => name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
export const dateLabel = (value) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(value));
export const timeLabel = (value) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
export const workflowTone = (status) => (status === 'Processed' ? 'green' : status === 'Not Started' ? 'gray' : 'gold');
