export async function triggerScheduleHistoryDownload({
  exportCsv,
  studentId,
  filters,
  filename,
  documentRef = document,
  urlApi = window.URL,
  schedule = window.setTimeout.bind(window),
}) {
  const blob = await exportCsv({ studentId, ...filters });
  const url = urlApi.createObjectURL(blob);
  const link = documentRef.createElement('a');
  link.href = url;
  link.download = filename;
  try {
    documentRef.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    schedule(() => urlApi.revokeObjectURL(url), 1000);
  }
}

export async function runScheduleHistoryExport({ lock, setLoading, setError, perform }) {
  if (lock.current) return false;
  lock.current = true;
  setLoading(true);
  setError('');
  try {
    await perform();
    return true;
  } catch (failure) {
    setError(`${failure.message || 'The CSV export failed.'} ${failure.hint || 'Retry the export; if the problem continues, contact support.'}`.trim());
    return false;
  } finally {
    lock.current = false;
    setLoading(false);
  }
}
