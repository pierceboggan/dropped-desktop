import type { RideAPI } from './types';

export function getRideAPI(): RideAPI | null {
  return window.dropped?.rides ?? null;
}
