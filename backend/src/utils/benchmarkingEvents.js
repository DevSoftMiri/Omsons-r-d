const listeners = new Map();

export function subscribeToBenchmarking(projectId, response) {
  const key = String(projectId);
  const projectListeners = listeners.get(key) || new Set();
  projectListeners.add(response);
  listeners.set(key, projectListeners);

  return () => {
    projectListeners.delete(response);
    if (projectListeners.size === 0) listeners.delete(key);
  };
}

export function publishBenchmarking(projectId, workbook) {
  const projectListeners = listeners.get(String(projectId));
  if (!projectListeners) return;

  for (const listener of projectListeners) listener(workbook);
  if (projectListeners.size === 0) listeners.delete(String(projectId));
}
