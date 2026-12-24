require("dotenv").config();
const app = require("./src/app");

// Only listen when run directly; Vercel serverless imports the app
// (via api/index.js) without listening.
if (require.main === module) {
  const PORT = process.env.PORT || 5050;
  app.listen(PORT, () => {
    console.log(`PixelMart server is running on port ${PORT}`);
  });
}

module.exports = app;
