import { app } from '../src/app';
import { generateContract } from '../src/api-contract';

console.log(JSON.stringify(generateContract(app.routes),null,2));
