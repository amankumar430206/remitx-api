// Runs before each test file loads the app; dotenv does not override these
import { testEnv } from './testEnv.js';

Object.assign(process.env, testEnv());
