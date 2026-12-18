const path = require('node:path');
function seasonOptions(args, currentYear = new Date().getFullYear()) {
  const options = { years: [], ui: path.resolve(__dirname, '../../sommarprat-ui'), publish: false, plan: false, episodeImages: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--ui') {
      if (!args[++i]) throw new Error('--ui requires the UI repository path.');
      options.ui = path.resolve(args[i]);
    } else if (args[i] === '--publish') options.publish = true;
    else if (args[i] === '--episode-images') options.episodeImages = true;
    else if (args[i] === '--plan') options.plan = true;
    else if (/^\d{4}$/.test(args[i])) options.years.push(Number(args[i]));
    else throw new Error(`Unknown argument: ${args[i]}`);
  }
  if (!options.years.length) throw new Error('Provide a year: npm run season -- 2027');
  options.years = [...new Set(options.years)].sort((a, b) => a - b);
  if (options.years.some(year => year < 2005 || (!options.plan && year > currentYear))) {
    throw new Error(`Choose a year from 2005 through ${currentYear}; future years can only use --plan.`);
  }
  return options;
}
module.exports = { seasonOptions };
