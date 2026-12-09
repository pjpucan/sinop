// Prints a new key pair for phone notifications. Put them in your environment variables.
import { generateVAPIDKeys } from "web-push";

const keys = generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}\nVAPID_PRIVATE_KEY=${keys.privateKey}`);
