export function errorHandler(error, _req, res, next) {
  if (res.headersSent) return next(error);

  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Invalid JSON. Send a valid JSON object containing the fields required by this endpoint.' });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request is too large. Send only the fields needed for this operation.' });
  }
  if (['MongooseServerSelectionError', 'MongoNetworkError', 'MongoServerSelectionError'].includes(error.name)) {
    return res.status(503).json({ message: 'The database is temporarily unavailable. Please try again later.' });
  }
  // Never return raw errors, request bodies, credentials or tokens to the client.
  console.error('API request failed:', error.name);
  return res.status(500).json({ message: 'Unable to complete your request. Please try again later; contact support if the problem continues.' });
}
