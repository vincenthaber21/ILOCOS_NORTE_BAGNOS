/**
 * Fast connection helpers for Tailscale Funnel / public HTTPS API.
 * Prefer /api/mobile/ping/ (no DB) over full health checks.
 */
import axios from 'axios';
import { getEffectiveApiBase } from './apiBase';

export const FAST_PING_TIMEOUT_MS = 2500;
export const FAST_REQUEST_TIMEOUT_MS = {
  excellent: 8000,
  good: 12000,
  poor: 18000,
  offline: 12000,
  default: 12000,
};

/**
 * One-shot reachability check against the lightweight ping endpoint.
 * Falls back to /api/mobile/health/ once if ping is missing.
 */
export async function pingServer(timeoutMs = FAST_PING_TIMEOUT_MS) {
  const baseURL = await getEffectiveApiBase();
  const root = String(baseURL || '').replace(/\/+$/, '');
  const start = Date.now();

  const tryUrl = async (path) => {
    const response = await axios.get(`${root}${path}`, {
      timeout: timeoutMs,
      validateStatus: () => true,
      headers: {
        Accept: 'application/json',
        Connection: 'keep-alive',
      },
    });
    return {
      connected: true,
      latency: Date.now() - start,
      url: root,
      status: response.status,
      data: response.data,
    };
  };

  try {
    return await tryUrl('/api/mobile/ping/');
  } catch (err) {
    if (err.response) {
      return {
        connected: true,
        latency: Date.now() - start,
        url: root,
        status: err.response.status,
      };
    }
    try {
      return await tryUrl('/api/mobile/health/');
    } catch (err2) {
      if (err2.response) {
        return {
          connected: true,
          latency: Date.now() - start,
          url: root,
          status: err2.response.status,
        };
      }
      return {
        connected: false,
        url: root,
        latency: Date.now() - start,
        error: err2.message || err.message || 'Network error',
      };
    }
  }
}
