import path from "node:path";
import { fileURLToPath } from "node:url";
import { scrapeTerem } from "../src/parser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataFile = path.join(__dirname, "..", "data", "houses.json");
const limitArg = process.argv.find((arg) => arg.startsWith("--limit="));
const limit = limitArg ? Number(limitArg.split("=")[1]) : 0;
let lastLog = 0;
let variantsRead = 0;

const result = await scrapeTerem({
  dataFile,
  limit,
  onPage: ({ pagesRead, queueSize, housesFound }) => {
    if (pagesRead === 1 || pagesRead - lastLog >= 10) {
      lastLog = pagesRead;
      console.log(`Прочитано страниц: ${pagesRead}, в очереди: ${queueSize}, серий найдено: ${housesFound}, вариантов уточнено: ${variantsRead}`);
    }
  },
  onVariant: () => {
    variantsRead += 1;
  },
  onSkip: ({ url, error }) => {
    console.log(`Пропуск страницы: ${url} (${error})`);
  },
});
console.log(`Готово: ${result.count} серий, ${result.pagesRead} страниц. Данные: ${dataFile}`);
