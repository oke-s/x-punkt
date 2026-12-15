// In-Memory-Store (nur Node: Tests und Dev-Server). Gleiches Interface wie sheetStore.js.
function createMemoryStore({ users = [], categories = [], points = [] } = {}) {
  const data = {
    users: users.map((u) => ({ username: '', password: '', salt: '', hash: '', token: '', ...u })),
    categories: categories.map((c) => ({ ...c })),
    points: points.map((p) => ({ ...p })),
  };
  return {
    getUsers: () => data.users.map((u) => ({ ...u })),
    updateUser(username, fields) {
      const user = data.users.find((u) => u.username === username);
      if (user) Object.assign(user, fields);
    },
    getCategories: () => data.categories.map((c) => ({ ...c })),
    addCategory: (c) => { data.categories.push({ ...c }); },
    getPoints: () => data.points.map((p) => ({ ...p })),
    addPoint: (p) => { data.points.push({ ...p }); },
  };
}

if (typeof module !== 'undefined') module.exports = { createMemoryStore };
