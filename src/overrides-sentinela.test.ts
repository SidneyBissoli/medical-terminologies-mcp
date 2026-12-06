// Sentinela dos overrides do npm (@sbissoli/mcp-tool-tests 0.6.0): reprova, dizendo qual remover,
// quando o terceiro consertou e um override do package.json ficou redundante, ou ninguém mais puxa
// a dependência. Sem overrides, só confere que o lockfile é legível — o próximo remendo já nasce vigiado.
import { suiteDosOverrides } from "@sbissoli/mcp-tool-tests/vitest";

suiteDosOverrides();
