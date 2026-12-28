import { defineConfig } from "drizzle-kit";

export default defineConfig({
  out: "./.sites-runtime/model-proposals",
  schema: "./db/schema.ts",
  dialect: "sqlite",
});
