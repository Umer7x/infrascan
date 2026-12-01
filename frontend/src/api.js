
const API_URL = import.meta.env.VITE_API_URL ?? "";

const TOKEN_KEY = "infrascan_token";

// Store JWT token for the current browser tab
export function saveToken(token) {
  sessionStorage.setItem(TOKEN_KEY, token);
}

// Retrieve saved JWT token
export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

// Logout
export function logout() {
  sessionStorage.removeItem(TOKEN_KEY);
}

export function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
}

// Common API request function
async function request(path, options = {}) {
  const token = getToken();

  const headers = {
    ...options.headers,
  };

  // JSON content type
  if (options.body && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  // Add JWT authentication token
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  let response;

  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new Error(
      "Cannot connect to FastAPI. Check that the backend is running."
    );
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;

    try {
      const error = await response.json();

      if (typeof error.detail === "string") {
        message = error.detail;
      }
    } catch {
      // Keep the HTTP error message
    }

    throw new Error(message);
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

// ===============================
// AUTHENTICATION API
// ===============================

export const authAPI = {
  // Register a new Inspector account
  register: (user) =>
    request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name: user.name,
        email: user.email,
        password: user.password,
      }),
    }),

  // Login with email and password
  login: async (email, password) => {
    const data = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email,
        password,
      }),
    });

    if (!data.access_token) {
      throw new Error(
        "Login succeeded but no token was returned."
      );
    }

    saveToken(data.access_token);

    return data;
  },

  // Get currently logged-in user
  getMe: () => request("/api/auth/me"),

  // Remove stored token
  logout: () => logout(),

  // Check whether a token is stored
  isAuthenticated: () => Boolean(getToken()),
};

// ===============================
// INFRASTRUCTURE ASSET API
// ===============================

export const assetAPI = {
  // Get all infrastructure assets
  getAll: () => request("/api/assets"),

  // Create a new asset
  create: (asset) =>
    request("/api/assets", {
      method: "POST",
      body: JSON.stringify(asset),
    }),

  // Update an existing asset
  update: (id, asset) =>
    request(`/api/assets/${id}`, {
      method: "PUT",
      body: JSON.stringify(asset),
    }),

  // Delete an asset
  delete: (id) =>
    request(`/api/assets/${id}`, {
      method: "DELETE",
    }),
};

// ===============================
// IMAGE UPLOAD API
// ===============================

export const imageAPI = {
  upload: async (file) => {
    const formData = new FormData();

    formData.append("file", file);

    return request("/api/upload", {
      method: "POST",
      body: formData,
    });
  },
};

// ===============================
// ADMINISTRATOR AND ROLE MANAGEMENT API
// ===============================

export const adminAPI = {
  // Get all registered users
  users: () => request("/api/admin/users"),

  // Get all five available roles
  roles: () => request("/api/admin/roles"),

  // Assign or update a user's role
  updateRole: (id, role) =>
    request(`/api/admin/users/${id}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
};
