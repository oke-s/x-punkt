// In-Memory-Store (nur Node: Tests und Dev-Server). Gleiches Interface wie sheetStore.js.
function createMemoryStore({ users = [], categories = [], points = [], proofs = [] } = {}) {
  const data = {
    users: users.map((u) => ({ username: '', password: '', salt: '', hash: '', token: '', ...u })),
    categories: categories.map((c) => ({ emoji: '', ...c })),
    points: points.map((p) => ({ status: '', decided_by: '', decided_at: '', ...p })),
    proofs: proofs.map((p) => ({ ...p })),
  };
  return {
    getUsers: () => data.users.map((u) => ({ ...u })),
    updateUser(username, fields) {
      const user = data.users.find((u) => u.username === username);
      if (user) Object.assign(user, fields);
    },
    getCategories: () => data.categories.map((c) => ({ ...c })),
    addCategory: (c) => { data.categories.push({ emoji: '', ...c }); },
    getPoints: () => data.points.map((p) => ({ ...p })),
    addPoint: (p) => { data.points.push({ status: '', decided_by: '', decided_at: '', ...p }); },
    updatePoint(id, fields) {
      const point = data.points.find((p) => p.id === id);
      if (point) Object.assign(point, fields);
    },
    getProofs: () => data.proofs.map((p) => ({ ...p })),
    addProof: (p) => { data.proofs.push({ ...p }); },
    deleteProof(id) {
      data.proofs = data.proofs.filter((p) => p.id !== id);
    },
  };
}

if (typeof module !== 'undefined') module.exports = { createMemoryStore };
