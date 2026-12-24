import { config } from 'zod/v4/core';

// Apply this before importing any schemas. The browser policy denies runtime code generation.
config({ jitless: true });
