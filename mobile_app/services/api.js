import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL, API_ENDPOINTS } from '../config';
import {
  getEffectiveApiBase,
  getCachedSessionId,
  setCachedSessionId,
  invalidateSessionCache,
  warmConnectionCaches,
} from '../utils/apiBase';
import { pingServer, FAST_REQUEST_TIMEOUT_MS, FAST_PING_TIMEOUT_MS } from '../utils/fastConnect';

// Connection state management - start optimistic
let connectionState = {
  isOnline: true, // Start as online (optimistic)
  lastCheck: null,
  quality: 'good', // Start with 'good' instead of 'unknown'
  latency: null,
  consecutiveFailures: 0, // Track consecutive failures
  lastSuccess: Date.now(), // Start with current time as last success
};

// Request queue for offline scenarios
const requestQueue = [];
let isProcessingQueue = false;

// Separate connection monitoring tunnel
let connectionMonitorInterval = null;
let isMonitoring = false;
const MONITOR_INTERVAL = 30000; // Background ping every 30s (was 10s)
const MAX_CONSECUTIVE_FAILURES = 3; // Only mark offline after 3 consecutive failures
const RECENT_OK_MS = 45000; // Skip pre-login probe if we succeeded recently

// Sync fallback for error messages; real requests resolve via getEffectiveApiBase().
const getBaseURL = () => API_BASE_URL;

// Tight timeouts for Tailscale Funnel HTTPS (old Cloudflare values were 20–45s)
const getTimeout = () =>
  FAST_REQUEST_TIMEOUT_MS[connectionState.quality] || FAST_REQUEST_TIMEOUT_MS.default;

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: getTimeout(),
  withCredentials: true, // Important for session cookies
  headers: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Connection': 'keep-alive',
  },
  // Add retry configuration
  validateStatus: function (status) {
    return status < 500; // Don't throw for 4xx errors, only 5xx
  },
  // Enable HTTP keep-alive
  httpAgent: false,
  httpsAgent: false,
});

// Update connection quality based on latency and success
function updateConnectionQuality(latency, success) {
  if (success) {
    // Reset failure counter on success
    connectionState.consecutiveFailures = 0;
    connectionState.lastSuccess = Date.now();
    connectionState.isOnline = true;
    
    if (latency !== null) {
      connectionState.latency = latency;
      
      if (latency < 500) {
        connectionState.quality = 'excellent';
      } else if (latency < 1500) {
        connectionState.quality = 'good';
      } else if (latency < 5000) {
        connectionState.quality = 'poor';
      } else {
        connectionState.quality = 'poor';
      }
    } else {
      // If we got success but no latency, assume good connection
      connectionState.quality = connectionState.quality === 'offline' ? 'good' : connectionState.quality;
    }
  } else {
    // Increment failure counter
    connectionState.consecutiveFailures++;
    
    // Only mark as offline after multiple consecutive failures
    if (connectionState.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      connectionState.quality = 'offline';
      connectionState.isOnline = false;
      connectionState.latency = null;
    } else {
      // Keep previous quality if we haven't failed enough times
      // This prevents false offline status from temporary network hiccups
      if (connectionState.quality === 'offline') {
        connectionState.quality = 'poor'; // Upgrade from offline to poor
      }
    }
  }
  
  connectionState.lastCheck = Date.now();
}

// Resolve server URL + attach session cookie on every request (RN has no browser cookie jar)
// Uses in-memory caches so we do not hit AsyncStorage on every call.
api.interceptors.request.use(
  async (config) => {
    config.timeout = config.timeout || getTimeout();
    config.metadata = { startTime: Date.now() };

    try {
      const base = await getEffectiveApiBase();
      if (base) config.baseURL = base;
    } catch {
      config.baseURL = API_BASE_URL;
    }

    try {
      const sessionId = await getCachedSessionId();
      if (sessionId) {
        const headers = config.headers || {};
        const existing = headers.Cookie || headers.cookie || '';
        if (!String(existing).includes('sessionid=')) {
          headers.Cookie = existing
            ? `${existing}; sessionid=${sessionId}`
            : `sessionid=${sessionId}`;
          config.headers = headers;
        }
      }
    } catch {
      // proceed without cookie
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// Add response interceptor for error handling and connection quality tracking
api.interceptors.response.use(
  (response) => {
    // Calculate latency
    if (response.config.metadata?.startTime) {
      const latency = Date.now() - response.config.metadata.startTime;
      updateConnectionQuality(latency, true);
    } else {
      // Even without latency, mark as success
      updateConnectionQuality(null, true);
    }
    
    // Update connection state - any response means we're online
    connectionState.isOnline = true;
    connectionState.lastCheck = Date.now();
    connectionState.lastSuccess = Date.now();
    connectionState.consecutiveFailures = 0; // Reset failures
    
    // If quality was offline, upgrade it
    if (connectionState.quality === 'offline') {
      connectionState.quality = 'good';
    }
    
    return response;
  },
  async (error) => {
    // Update connection state on error - but be more lenient
    if (error.code === 'ERR_NETWORK' || !error.response) {
      // Only mark as offline if we've had multiple failures
      // Don't immediately mark offline on single network error
      updateConnectionQuality(null, false);
      // Don't immediately set isOnline to false - let the failure counter handle it
    } else if (error.config?.metadata?.startTime) {
      // If we got a response (even error), server is reachable
      if (error.response) {
        const latency = Date.now() - error.config.metadata.startTime;
        updateConnectionQuality(latency, true);
      } else {
        const latency = Date.now() - error.config.metadata.startTime;
        updateConnectionQuality(latency, false);
      }
    }
    
    if (error.response?.status === 401) {
      // Unauthorized – clear ALL session/credential storage and auto-logout
      await triggerAutoLogout();
    }
    
    // Improve error messages
    if (error.code === 'ECONNABORTED') {
      error.message = 'Request timeout. Please check your connection and try again.';
    } else if (error.code === 'ERR_NETWORK' || !error.response) {
      error.message = 'Network error. Please check your internet connection and server URL.';
    } else if (error.response?.status >= 500) {
      error.message = 'Server error. Please try again later.';
    }
    
    return Promise.reject(error);
  }
);

// Lean retry — fewer attempts, shorter backoff (was 3 retries × 1–4s)
async function retryRequest(requestFn, maxRetries = 1, baseDelay = 400) {
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await requestFn();
    } catch (error) {
      lastError = error;

      if (error.response?.status >= 400 && error.response?.status < 500 && error.response?.status !== 408) {
        throw error;
      }
      if (attempt >= maxRetries) throw error;

      const delay = baseDelay * Math.pow(2, attempt) + Math.random() * 200;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}

function recentlyOnline() {
  return (
    connectionState.isOnline &&
    connectionState.quality !== 'offline' &&
    connectionState.lastSuccess &&
    Date.now() - connectionState.lastSuccess < RECENT_OK_MS
  );
}

// Fast ping (no /admin fallbacks — those added seconds of delay)
const quickConnectionTest = async (timeout = FAST_PING_TIMEOUT_MS) => {
  const result = await pingServer(timeout);
  if (result.connected) {
    updateConnectionQuality(result.latency, true);
  } else {
    updateConnectionQuality(null, false);
  }
  return result;
};

const testConnection = async (maxAttempts = 1) => {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const result = await quickConnectionTest(FAST_PING_TIMEOUT_MS);
    if (result.connected) {
      return {
        connected: true,
        url: result.url,
        latency: result.latency,
        quality: connectionState.quality,
      };
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }
  const baseURL = await getEffectiveApiBase();
  updateConnectionQuality(null, false);
  return {
    connected: false,
    url: baseURL,
    error:
      'Cannot reach server. Check internet, Funnel URL, and that BAGNOS is running.',
  };
};

const startConnectionMonitor = () => {
  if (isMonitoring) return;
  isMonitoring = true;

  warmConnectionCaches()
    .then(() => quickConnectionTest(FAST_PING_TIMEOUT_MS))
    .catch(() => {});

  connectionMonitorInterval = setInterval(async () => {
    try {
      const result = await quickConnectionTest(FAST_PING_TIMEOUT_MS);
      if (result?.connected) {
        connectionState.isOnline = true;
      }
    } catch {
      // silent
    }
  }, MONITOR_INTERVAL);
};

// Stop connection monitoring
const stopConnectionMonitor = () => {
  if (connectionMonitorInterval) {
    clearInterval(connectionMonitorInterval);
    connectionMonitorInterval = null;
  }
  isMonitoring = false;
};

// Get connection state
export const getConnectionState = () => ({ ...connectionState });

// ── Auto-logout callback ──────────────────────────────────────────────────────
// App.js registers a handler here; the 401 interceptor calls it so the UI
// can navigate back to the Login screen without the service layer needing a
// navigation reference.
let _logoutCallback = null;

export const setLogoutCallback = (cb) => {
  _logoutCallback = cb;
};

// ── In-memory session marker ──────────────────────────────────────────────────
// This variable lives in JS heap. It is automatically cleared (set to null)
// whenever the process is killed — including when the user swipes the app
// away from the Android/iOS recent-apps screen.
// App.js uses it in checkAuth() to detect a cold start after a kill and force
// re-authentication, making swipe-from-recents behave like a proper logout.
let _inMemorySession = null;

export const setInMemorySession = (marker) => { _inMemorySession = marker; };
export const getInMemorySession = () => _inMemorySession;
export const clearInMemorySession = () => { _inMemorySession = null; };

export const triggerAutoLogout = async () => {
  // Clear all local session data
  clearInMemorySession();
  invalidateSessionCache();
  await AsyncStorage.multiRemove(['memberData', 'sessionId', 'storedUsername', 'storedPin']);
  await AsyncStorage.setItem('explicitLogout', 'true');
  if (_logoutCallback) {
    _logoutCallback();
  }
};

// Check connection state - be optimistic
export const isConnected = () => {
  // If we had a recent success, consider online even if current check failed
  if (connectionState.lastSuccess && (Date.now() - connectionState.lastSuccess) < 30000) {
    return true; // Consider online if we had success in last 30 seconds
  }
  return connectionState.isOnline;
};

// Start connection monitoring tunnel
export const startMonitoring = () => {
  startConnectionMonitor();
};

// Stop connection monitoring
export const stopMonitoring = () => {
  stopConnectionMonitor();
};

export const authService = {
  async checkConnection() {
    const result = await testConnection();
    return result.connected;
  },
  
  async checkConnectionDetailed() {
    return await testConnection();
  },
  
  getConnectionState() {
    return getConnectionState();
  },
  
  // Start background monitoring
  startMonitoring() {
    startConnectionMonitor();
  },
  
  // Stop background monitoring
  stopMonitoring() {
    stopConnectionMonitor();
  },

  async login(username, pin, retries = 2) {
    let lastError;

    if (!username || !username.trim()) {
      throw 'Username is required';
    }
    if (!pin || !pin.trim()) {
      throw 'PIN is required';
    }
    if (!/^\d{4}$/.test(pin)) {
      throw 'PIN must be exactly 4 digits';
    }

    // Skip slow pre-flight if we already reached the server recently.
    // Only ping once when we think we are offline.
    if (!recentlyOnline()) {
      const probe = await quickConnectionTest(FAST_PING_TIMEOUT_MS);
      if (!probe.connected) {
        // Still try login once — ping may fail while POST works; don't burn seconds retrying.
        console.log('Pre-login ping failed; attempting login anyway');
      }
    }

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await api.post(API_ENDPOINTS.LOGIN, {
          username: username.trim(),
          pin: pin.trim(),
        }, { timeout: getTimeout() });

        if (response.data && response.data.success === true) {
          if (response.data.member) {
            await AsyncStorage.setItem('memberData', JSON.stringify(response.data.member));
          }
          if (response.data.session_id) {
            await AsyncStorage.setItem('sessionId', response.data.session_id);
            setCachedSessionId(response.data.session_id);
          }
          await AsyncStorage.setItem('storedUsername', username.trim());
          await AsyncStorage.setItem('storedPin', pin.trim());
          setInMemorySession(username.trim());
          return response.data;
        }

        return {
          success: false,
          error: response.data?.error || response.data?.message || 'Login failed',
          attempts_remaining: response.data?.attempts_remaining,
          locked: response.data?.locked || false,
        };
      } catch (error) {
        lastError = error;

        if (error.response?.status === 400) {
          throw error.response?.data?.error || 'Invalid input. Please check your username and PIN.';
        }
        if (error.response?.status === 401) {
          return {
            success: false,
            error: error.response?.data?.error || 'Invalid username or PIN. Please try again.',
            attempts_remaining: error.response?.data?.attempts_remaining,
          };
        }
        if (error.response?.status === 403) {
          const data = error.response?.data || {};
          return {
            success: false,
            error: data.error || 'Your account is inactive. Please contact administrator.',
            locked: data.locked || false,
          };
        }
        if (error.response?.status === 404) {
          throw error.response?.data?.error || 'User not found. Please check your username.';
        }
        if (error.response?.status === 500) {
          throw error.response?.data?.error || 'Server error. Please try again later.';
        }
        if (error.response?.status >= 400 && error.response?.status < 500) {
          throw error.response?.data?.error || error.message || 'Login failed';
        }

        if (
          attempt < retries &&
          (error.code === 'ERR_NETWORK' ||
            error.code === 'ECONNABORTED' ||
            error.response?.status >= 500)
        ) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }

        if (error.response?.data?.error) {
          throw error.response.data.error;
        }
        if (error.code === 'ERR_NETWORK' || !error.response) {
          const failedUrl = await getEffectiveApiBase();
          throw `Cannot connect to server at ${failedUrl}\n\nCheck internet, Funnel URL, and that BAGNOS is running.`;
        }
        throw error.message || 'Login failed. Please try again.';
      }
    }

    throw lastError?.message || 'Login failed after multiple attempts';
  },

  async logout() {
    // Call server logout to invalidate the session cookie
    try {
      await api.post(API_ENDPOINTS.LOGOUT);
    } catch {
      // Ignore network errors — we still want to clear local state
    }

    // Clear in-memory session marker
    clearInMemorySession();

    // Clear local session data
    await AsyncStorage.removeItem('memberData');
    await AsyncStorage.removeItem('sessionId');
    invalidateSessionCache();
    // Keep storedPin and storedUsername so fingerprint login works after logout.
    // Set explicitLogout flag to prevent auto-login on next app open.
    await AsyncStorage.setItem('explicitLogout', 'true');
    // biometricEnabled is intentionally kept so fingerprint stays enabled
    // across logouts — the user should not have to re-enable it every session.
    // storedUsername is intentionally kept so the PIN screen
    // pre-fills the username after logout.
  },

  // Clears only the session (memberData, sessionId) but keeps stored
  // username/PIN so fingerprint login continues to work after expiry.
  async clearSession() {
    await AsyncStorage.removeItem('memberData');
    await AsyncStorage.removeItem('sessionId');
    invalidateSessionCache();
  },

  async getStoredMember() {
    const memberData = await AsyncStorage.getItem('memberData');
    return memberData ? JSON.parse(memberData) : null;
  },

  async getStoredCredentials() {
    const username = await AsyncStorage.getItem('storedUsername');
    const pin = await AsyncStorage.getItem('storedPin');
    if (username && pin) {
      return { username, pin };
    }
    return null;
  },

  async autoLogin() {
    try {
      const credentials = await this.getStoredCredentials();
      if (!credentials) {
        return { success: false, error: 'No stored credentials' };
      }
      
      // Fast path: only probe if we look offline
      if (!recentlyOnline()) {
        await quickConnectionTest(FAST_PING_TIMEOUT_MS);
      }

      console.log('Auto-login: Attempting login with stored credentials...');
      const result = await this.login(credentials.username, credentials.pin, 2);
      console.log('Auto-login: Success!');
      return result;
    } catch (error) {
      console.log('Auto-login failed:', error);
      return { 
        success: false, 
        error: typeof error === 'string' ? error : (error.message || 'Auto-login failed') 
      };
    }
  },
};

export const accountService = {
  async getAccountInfo() {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.ACCOUNT_INFO);
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to fetch account info';
    });
  },

  async getAccountSummary(year = null, month = null) {
    return retryRequest(async () => {
      const params = {};
      if (year) params.year = year;
      if (month) params.month = month;
      const response = await api.get(API_ENDPOINTS.ACCOUNT_SUMMARY, { params });
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to fetch account summary';
    });
  },

  async getTransactionHistory(page = 1, limit = 20) {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.TRANSACTIONS, {
        params: { page, limit },
      });
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to fetch transactions';
    });
  },

  async getBalanceTransactions(page = 1, limit = 20) {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.BALANCE_TRANSACTIONS, {
        params: { page, limit },
      });
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to fetch balance transactions';
    });
  },

  async requestRefund(transactionId, reason, itemIds = []) {
    try {
      const body = { transaction_id: transactionId };
      if (reason) body.refund_reason = reason;
      if (itemIds && itemIds.length > 0) body.refund_item_ids = itemIds;
      const response = await api.post(API_ENDPOINTS.REQUEST_REFUND, body);
      return response.data;
    } catch (error) {
      throw error.response?.data?.error || error.message || 'Failed to submit refund request';
    }
  },
};

export const productService = {
  async getProducts({ search = '', category = '' } = {}) {
    return retryRequest(async () => {
      const params = {};
      if (search) params.search = search;
      if (category) params.category = category;
      const response = await api.get(API_ENDPOINTS.PRODUCTS, { params });
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to load products';
    });
  },
};

export const loanService = {
  async getLoans() {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.LOANS);
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to load loans';
    });
  },

  async getLoanDetail(loanId) {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.LOAN_DETAIL(loanId));
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to load loan details';
    });
  },
};

export const savingsService = {
  async getSavings() {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.SAVINGS);
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to load savings';
    });
  },

  async getSavingsDetail(accountId) {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.SAVINGS_DETAIL(accountId));
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to load savings details';
    });
  },
};

export const shareCapitalService = {
  async getShareCapital() {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.SHARE_CAPITAL);
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to load share capital';
    });
  },
};

export const fundTransferService = {
  async searchMember(query) {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.SEARCH_MEMBER, {
        params: { query: query.trim() },
      });
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to search member';
    });
  },

  async scanQRCode(token) {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.QR_SCAN, {
        params: { token: token.trim() },
      });
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Invalid QR code';
    });
  },

  async getMyQRCode() {
    return retryRequest(async () => {
      const response = await api.get(API_ENDPOINTS.QR_MY_CODE);
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to load QR code';
    });
  },

  async regenerateMyQR() {
    try {
      const response = await api.post(API_ENDPOINTS.QR_REGENERATE);
      return response.data;
    } catch (error) {
      throw error.response?.data?.error || error.message || 'Failed to regenerate QR code';
    }
  },

  async requestTransferOTP(recipientRfid, amount, notes = '') {
    return retryRequest(async () => {
      const response = await api.post(API_ENDPOINTS.REQUEST_TRANSFER_OTP, {
        recipient_rfid: recipientRfid.trim(),
        amount: parseFloat(amount),
        notes: notes.trim(),
      });
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to request OTP';
    });
  },

  async verifyTransferOTP(otpCode) {
    // No retry — fund transfer must not be retried silently.
    // If the transfer succeeded but the response was lost, a retry would fail
    // with "Invalid OTP" since the OTP is already marked as used.
    try {
      const response = await api.post(API_ENDPOINTS.VERIFY_TRANSFER_OTP, {
        otp_code: otpCode.trim(),
      });
      return response.data;
    } catch (error) {
      throw error.response?.data?.error || error.message || 'Failed to verify OTP';
    }
  },

  async requestBiometricOTP() {
    return retryRequest(async () => {
      const response = await api.post(API_ENDPOINTS.REQUEST_BIOMETRIC_OTP);
      return response.data;
    }).catch(error => {
      throw error.response?.data?.error || error.message || 'Failed to request OTP';
    });
  },

  async verifyBiometricOTP(otpCode) {
    try {
      const response = await api.post(API_ENDPOINTS.VERIFY_BIOMETRIC_OTP, {
        otp_code: otpCode.trim(),
      });
      return response.data;
    } catch (error) {
      throw error.response?.data?.error || error.message || 'Failed to verify OTP';
    }
  },
};

export const connectionService = {
  /** Public endpoint; uses same base URL as Settings → Server URL when set. */
  async fetchStoreInfo() {
    try {
      const base = await getEffectiveApiBase();
      if (!base) return null;
      const response = await api.get(`${base}/api/mobile/store-info/`);
      return response.data;
    } catch {
      return null;
    }
  },
};

export const adminService = {
  async getImportantDetails() {
    try {
      const response = await api.get(API_ENDPOINTS.ADMIN_IMPORTANT_DETAILS);
      return response.data;
    } catch (error) {
      throw error.response?.data?.error || error.message || 'Failed to load important details';
    }
  },
  async getCheckoutQueueStatus() {
    try {
      const response = await api.get(API_ENDPOINTS.ADMIN_CHECKOUT_QUEUE_STATUS);
      return response.data;
    } catch (error) {
      throw error.response?.data?.error || error.message || 'Failed to load checkout queue status';
    }
  },
  async getOperationalWatchlist() {
    try {
      const response = await api.get(API_ENDPOINTS.ADMIN_OPERATIONAL_WATCHLIST);
      return response.data;
    } catch (error) {
      throw error.response?.data?.error || error.message || 'Failed to load operational watchlist';
    }
  },
};

export default api;

