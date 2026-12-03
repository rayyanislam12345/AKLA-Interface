// Imported first by a service's entry file: from here on, a request the main
// Anthropic key is refused for lack of credit goes out again with
// ANTHROPIC_API_KEY_BACKUP (see anthropicFallback.js). Does nothing when no
// backup key is set.
import { installAnthropicFallback } from "./anthropicFallback.js";

installAnthropicFallback();
