// lib/merchants.js — known merchants: display name, brand colour, logo key and the spellings
// banks use for them in statements (Canada first, then US and Europe).
// Plain data, no requires: bundled by esbuild into the browser engine and read by
// scripts/build-merchant-logos.js. Logos live in public/img/merchants/<key>.png (no outside requests).
//
// match: upper-case fragments as they appear in a bank description. lib/supplier.js matches them
// on word edges («SHELL» never hits «SHELLY'S») after turning «*» and «_» into spaces, so a
// fragment must start and end with a letter, digit or symbol that stays in the text («A&W», «DISNEY+»);
// never end one with «#» (the store number follows it). The first merchant whose fragment matches
// wins, so keep the more specific ones above the general ones (Uber Eats above Uber, YouTube above Google).
'use strict';

const M = (key, name, domain, color, match) => ({ key, name, domain, color, match });

const MERCHANTS = [
  // money transfers first: an e-transfer description carries a person's name («… TO MIKE ROGERS»)
  M('interac', 'Interac', 'interac.ca', '#FFB800', ['INTERAC E-TRANSFER', 'INTERAC ETRNSFR', 'INTERAC E-TRF', 'E-TRANSFER', 'ETRANSFER', 'E-TFR', 'E TRANSFER', 'INTERAC TRANSFER', 'VIREMENT INTERAC']),

  // telecom
  M('rogers', 'Rogers', 'rogers.com', '#DA291C', ['ROGERS', 'ROGERS WIRELESS', 'ROGERS COMMUNICATIONS', 'ROGERS.COM', 'ROGERS CABLE', 'ROGERS BANK']),
  M('bell', 'Bell', 'bell.ca', '#00549A', ['BELL CANADA', 'BELL MOBILITY', 'BELL MTS', 'BELL ALIANT', 'BELL INTERNET', 'BELL TV', 'BELL FIBE', 'BELL.CA']),
  M('telus', 'Telus', 'telus.com', '#4B286D', ['TELUS', 'TELUS MOBILITY', 'TELUS COMMUNICATIONS']),
  M('fido', 'Fido', 'fido.ca', '#FFD100', ['FIDO', 'FIDO MOBILE', 'FIDO SOLUTIONS', 'FIDO.CA']),
  M('koodo', 'Koodo', 'koodomobile.com', '#00B2A9', ['KOODO', 'KOODO MOBILE']),
  M('freedommobile', 'Freedom Mobile', 'freedommobile.ca', '#E35205', ['FREEDOM MOBILE', 'FREEDOMMOBILE', 'SHAW FREEDOM']),
  M('virginplus', 'Virgin Plus', 'virginplus.ca', '#E10A0A', ['VIRGIN PLUS', 'VIRGINPLUS', 'VIRGIN MOBILE', 'VIRGIN MOBILE CANADA']),
  M('videotron', 'Videotron', 'videotron.com', '#FFD200', ['VIDEOTRON', 'VIDÉOTRON']),
  M('shaw', 'Shaw', 'shaw.ca', '#0097D7', ['SHAW CABLE', 'SHAW COMMUNICATIONS', 'SHAW DIRECT', 'SHAW.CA', 'SHAW CABLESYSTEMS']),
  M('chatr', 'Chatr', 'chatrwireless.com', '#E5007D', ['CHATR', 'CHATR WIRELESS']),
  M('publicmobile', 'Public Mobile', 'publicmobile.ca', '#1D4E89', ['PUBLIC MOBILE', 'PUBLICMOBILE']),
  M('luckymobile', 'Lucky Mobile', 'luckymobile.ca', '#FFDD00', ['LUCKY MOBILE', 'LUCKYMOBILE']),
  M('eastlink', 'Eastlink', 'eastlink.ca', '#00A0DF', ['EASTLINK']),
  M('cogeco', 'Cogeco', 'cogeco.ca', '#0067B1', ['COGECO']),
  M('starlink', 'Starlink', 'starlink.com', '#000000', ['STARLINK']),
  M('tmobile', 'T-Mobile', 't-mobile.com', '#E20074', ['T-MOBILE', 'TMOBILE', 'T MOBILE', 'METRO BY T-MOBILE']),
  M('verizon', 'Verizon', 'verizon.com', '#CD040B', ['VERIZON', 'VERIZON WIRELESS', 'VZWRLSS']),
  M('att', 'AT&T', 'att.com', '#00A8E0', ['AT&T', 'AT & T', 'ATT BILL', 'ATT PAYMENT', 'AT&T MOBILITY']),
  M('xfinity', 'Xfinity', 'xfinity.com', '#000000', ['XFINITY', 'COMCAST']),
  M('vodafone', 'Vodafone', 'vodafone.com', '#E60000', ['VODAFONE']),

  // groceries
  M('farmboy', 'Farm Boy', 'farmboy.ca', '#00703C', ['FARM BOY', 'FARMBOY']),
  M('loblaws', 'Loblaws', 'loblaws.ca', '#F15A22', ['LOBLAWS', 'LOBLAW']),
  M('superstore', 'Real Canadian Superstore', 'realcanadiansuperstore.ca', '#E31837', ['REAL CANADIAN SUPERSTORE', 'REAL CDN SUPERSTORE', 'RCSS', 'ATLANTIC SUPERSTORE', 'SUPERSTORE']),
  M('nofrills', 'No Frills', 'nofrills.ca', '#FFE600', ['NO FRILLS', 'NOFRILLS']),
  M('metro', 'Metro', 'metro.ca', '#E2001A', ['METRO', 'METRO INC', 'METRO ONTARIO', 'METRO PLUS', 'METRO.CA', 'METRO EPICERIE']),
  M('sobeys', 'Sobeys', 'sobeys.com', '#007A3D', ['SOBEYS', 'SOBEY']),
  M('foodbasics', 'Food Basics', 'foodbasics.ca', '#FFCB05', ['FOOD BASICS', 'FOODBASICS']),
  M('freshco', 'FreshCo', 'freshco.com', '#7AB800', ['FRESHCO', 'FRESH CO']),
  M('gianttiger', 'Giant Tiger', 'gianttiger.com', '#E21C2A', ['GIANT TIGER', 'GIANTTIGER']),
  M('instacart', 'Instacart', 'instacart.ca', '#43B02A', ['INSTACART']),
  M('wholefoods', 'Whole Foods', 'wholefoodsmarket.com', '#00674B', ['WHOLE FOODS', 'WHOLEFOODS', 'WHOLEFDS', 'WHOLE FOODS MARKET']),
  M('traderjoes', "Trader Joe's", 'traderjoes.com', '#C8102E', ["TRADER JOE'S", 'TRADER JOES', 'TRADER JOE']),
  M('kroger', 'Kroger', 'kroger.com', '#134E9C', ['KROGER']),
  M('tesco', 'Tesco', 'tesco.com', '#00539F', ['TESCO', 'TESCO STORES']),
  M('sainsburys', "Sainsbury's", 'sainsburys.co.uk', '#F06C00', ["SAINSBURY'S", 'SAINSBURYS', 'SAINSBURY']),
  M('aldi', 'Aldi', 'aldi.us', '#00005F', ['ALDI', 'ALDI SUED', 'ALDI SÜD', 'ALDI NORD']),
  M('lidl', 'Lidl', 'lidl.com', '#0050AA', ['LIDL']),
  M('carrefour', 'Carrefour', 'carrefour.fr', '#004E9F', ['CARREFOUR']),
  M('rewe', 'Rewe', 'rewe.de', '#CC071E', ['REWE', 'REWE MARKT']),
  M('edeka', 'Edeka', 'edeka.de', '#005CA9', ['EDEKA']),

  // big box, home, hardware
  M('walmart', 'Walmart', 'walmart.ca', '#0071CE', ['WALMART', 'WAL-MART', 'WAL MART', 'WM SUPERCENTER', 'WALMART.CA', 'WALMART.COM']),
  M('costco', 'Costco', 'costco.ca', '#E31837', ['COSTCO', 'COSTCO WHOLESALE', 'COSTCO GAS', 'COSTCO.CA']),
  M('canadiantire', 'Canadian Tire', 'canadiantire.ca', '#D52B1E', ['CANADIAN TIRE', 'CDN TIRE', 'CANADIAN TIRE GAS', 'CANADIANTIRE']),
  M('homedepot', 'Home Depot', 'homedepot.ca', '#F96302', ['HOME DEPOT', 'HOMEDEPOT', 'THE HOME DEPOT']),
  M('lowes', "Lowe's", 'lowes.com', '#004990', ["LOWE'S", 'LOWES', 'LOWES.CA', 'LOWES.COM']),
  M('rona', 'RONA', 'rona.ca', '#003DA5', ['RONA', 'RONA INC', 'RONA.CA', 'RONA+']),
  M('ikea', 'IKEA', 'ikea.com', '#0058A3', ['IKEA']),
  M('bestbuy', 'Best Buy', 'bestbuy.ca', '#0046BE', ['BEST BUY', 'BESTBUY', 'BESTBUY.CA']),
  M('staples', 'Staples', 'staples.ca', '#CC0000', ['STAPLES', 'STAPLES.CA', 'STAPLES CANADA']),
  M('structube', 'Structube', 'structube.com', '#000000', ['STRUCTUBE']),
  M('wayfair', 'Wayfair', 'wayfair.ca', '#7F187F', ['WAYFAIR']),
  M('michaels', 'Michaels', 'michaels.com', '#C8102E', ['MICHAELS STORES', 'MICHAELS.COM', 'MICHAELS ARTS', 'MICHAELS CRAFT', 'MICHAELS STORE']),
  M('dollarama', 'Dollarama', 'dollarama.com', '#009A44', ['DOLLARAMA']),
  M('target', 'Target', 'target.com', '#CC0000', ['TARGET', 'TARGET.COM', 'TARGET STORE']),
  M('toysrus', 'Toys R Us', 'toysrus.ca', '#005CB9', ['TOYS R US', 'TOYSRUS']),
  M('mediamarkt', 'MediaMarkt', 'mediamarkt.de', '#DF0000', ['MEDIA MARKT', 'MEDIAMARKT']),

  // pharmacy, drugstore
  M('shoppers', 'Shoppers Drug Mart', 'shoppersdrugmart.ca', '#D71920', ['SHOPPERS DRUG MART', 'SHOPPERS DRUG', 'SHOPPERSDRUGMART', 'SDM', 'PHARMAPRIX']),
  M('rexall', 'Rexall', 'rexall.ca', '#0055A5', ['REXALL']),
  M('jeancoutu', 'Jean Coutu', 'jeancoutu.com', '#003DA5', ['JEAN COUTU', 'JEANCOUTU']),
  M('cvs', 'CVS', 'cvs.com', '#CC0000', ['CVS', 'CVS/PHARMACY', 'CVS PHARMACY']),
  M('walgreens', 'Walgreens', 'walgreens.com', '#E31837', ['WALGREENS']),
  M('dm', 'dm', 'dm.de', '#003E7E', ['DM DROGERIE', 'DM-DROGERIE', 'DM DROGERIEMARKT', 'DM-DROGERIE MARKT', 'DM FIL']),
  M('rossmann', 'Rossmann', 'rossmann.de', '#C3002D', ['ROSSMANN']),
  M('sephora', 'Sephora', 'sephora.com', '#000000', ['SEPHORA']),

  // clothing, sport, books
  M('homesense', 'HomeSense', 'homesense.ca', '#B5121B', ['HOMESENSE', 'HOME SENSE']),
  M('winners', 'Winners', 'winners.ca', '#C8102E', ['WINNERS', 'WINNERS.CA']),
  M('marshalls', 'Marshalls', 'marshalls.ca', '#00205B', ['MARSHALLS']),
  M('sportchek', 'Sport Chek', 'sportchek.ca', '#D2232A', ['SPORT CHEK', 'SPORTCHEK', 'SPORT-CHEK']),
  M('indigo', 'Indigo', 'indigo.ca', '#0F4C81', ['INDIGO BOOKS', 'INDIGO.CA', 'INDIGO CHAPTERS', 'CHAPTERS', 'INDIGO RETAIL']),
  M('hudsonsbay', "Hudson's Bay", 'thebay.com', '#000000', ["HUDSON'S BAY", 'HUDSONS BAY', 'THEBAY.COM', 'THE BAY', 'HBC']),
  M('simons', 'Simons', 'simons.ca', '#000000', ['SIMONS', 'LA MAISON SIMONS', 'SIMONS.CA']),
  M('roots', 'Roots', 'roots.com', '#5C3A21', ['ROOTS CANADA', 'ROOTS.COM', 'ROOTS LTD', 'ROOTS STORE']),
  M('lululemon', 'Lululemon', 'lululemon.com', '#D22030', ['LULULEMON']),
  M('aritzia', 'Aritzia', 'aritzia.com', '#000000', ['ARITZIA']),
  M('oldnavy', 'Old Navy', 'oldnavy.ca', '#003764', ['OLD NAVY', 'OLDNAVY']),
  M('gap', 'Gap', 'gap.com', '#002D62', ['GAP STORE', 'GAP OUTLET', 'GAP.COM', 'GAP.CA', 'GAP CANADA', 'GAP KIDS', 'GAPKIDS', 'GAP FACTORY']),
  M('zara', 'Zara', 'zara.com', '#000000', ['ZARA', 'ZARA.COM', 'ZARA HOME']),
  M('hm', 'H&M', 'hm.com', '#E50010', ['H&M', 'H & M', 'HENNES', 'HENNES & MAURITZ']),
  M('uniqlo', 'Uniqlo', 'uniqlo.com', '#FF0000', ['UNIQLO']),
  M('nike', 'Nike', 'nike.com', '#111111', ['NIKE', 'NIKE.COM', 'NIKE STORE', 'NIKE FACTORY']),
  M('adidas', 'Adidas', 'adidas.com', '#000000', ['ADIDAS']),
  M('decathlon', 'Decathlon', 'decathlon.ca', '#0082C3', ['DECATHLON']),
  M('petsmart', 'PetSmart', 'petsmart.ca', '#E31837', ['PETSMART', 'PET SMART']),
  M('petvalu', 'Pet Valu', 'petvalu.com', '#5BA23E', ['PET VALU', 'PETVALU']),

  // coffee, fast food, restaurants, delivery
  M('timhortons', 'Tim Hortons', 'timhortons.ca', '#C8102E', ['TIM HORTONS', "TIM HORTON'S", 'TIMHORTONS', 'TIM HORTON']),
  M('starbucks', 'Starbucks', 'starbucks.com', '#00704A', ['STARBUCKS', 'STARBUCKS COFFEE']),
  M('secondcup', 'Second Cup', 'secondcup.com', '#7B2C3E', ['SECOND CUP']),
  M('dunkin', "Dunkin'", 'dunkindonuts.com', '#FF671F', ["DUNKIN'", 'DUNKIN', 'DUNKIN DONUTS']),
  M('mcdonalds', "McDonald's", 'mcdonalds.com', '#FFC72C', ["MCDONALD'S", 'MCDONALDS', 'MC DONALDS', "MC DONALD'S"]),
  M('aw', 'A&W', 'aw.ca', '#E85A1B', ['A&W', 'A & W', 'A&W RESTAURANT']),
  M('subway', 'Subway', 'subway.com', '#008C15', ['SUBWAY']),
  M('harveys', "Harvey's", 'harveys.ca', '#E2231A', ["HARVEY'S", 'HARVEYS']),
  M('swisschalet', 'Swiss Chalet', 'swisschalet.com', '#C8102E', ['SWISS CHALET']),
  M('wendys', "Wendy's", 'wendys.com', '#E2203D', ["WENDY'S", 'WENDYS']),
  M('burgerking', 'Burger King', 'bk.com', '#D62300', ['BURGER KING', 'BURGERKING']),
  M('kfc', 'KFC', 'kfc.ca', '#A3080C', ['KFC']),
  M('popeyes', 'Popeyes', 'popeyes.com', '#FF7900', ['POPEYES']),
  M('tacobell', 'Taco Bell', 'tacobell.com', '#702082', ['TACO BELL', 'TACOBELL']),
  M('dairyqueen', 'Dairy Queen', 'dairyqueen.com', '#EE3E42', ['DAIRY QUEEN', 'DAIRYQUEEN']),
  M('fiveguys', 'Five Guys', 'fiveguys.com', '#D21033', ['FIVE GUYS']),
  M('chickfila', 'Chick-fil-A', 'chick-fil-a.com', '#E51636', ['CHICK-FIL-A', 'CHICKFILA', 'CHICK FIL A']),
  M('chipotle', 'Chipotle', 'chipotle.com', '#A81612', ['CHIPOTLE', 'CHIPOTLE MEXICAN']),
  M('pizzapizza', 'Pizza Pizza', 'pizzapizza.ca', '#F26522', ['PIZZA PIZZA', 'PIZZAPIZZA']),
  M('pizzahut', 'Pizza Hut', 'pizzahut.ca', '#EE3124', ['PIZZA HUT', 'PIZZAHUT']),
  M('dominos', "Domino's", 'dominos.ca', '#006491', ["DOMINO'S", 'DOMINOS', 'DOMINOS PIZZA']),
  M('bostonpizza', 'Boston Pizza', 'bostonpizza.com', '#B7141F', ['BOSTON PIZZA']),
  M('doordash', 'DoorDash', 'doordash.com', '#FF3008', ['DOORDASH', 'DD DOORDASH']),
  M('ubereats', 'Uber Eats', 'ubereats.com', '#06C167', ['UBER EATS', 'UBEREATS', 'UBER *EATS', 'UBER* EATS']),
  M('skipthedishes', 'SkipTheDishes', 'skipthedishes.com', '#FF8000', ['SKIPTHEDISHES', 'SKIP THE DISHES', 'SKIPTHEDISHES.COM']),

  // transport
  M('uber', 'Uber', 'uber.com', '#000000', ['UBER', 'UBER* TRIP', 'UBER *TRIP', 'UBER TRIP', 'UBER CANADA', 'UBER BV', 'UBER.COM']),
  M('lyft', 'Lyft', 'lyft.com', '#FF00BF', ['LYFT']),
  M('aircanada', 'Air Canada', 'aircanada.com', '#F01428', ['AIR CANADA', 'AIRCANADA', 'AIR CANADA ROUGE']),
  M('westjet', 'WestJet', 'westjet.com', '#00AEC7', ['WESTJET', 'WEST JET']),
  M('porter', 'Porter Airlines', 'flyporter.com', '#002D62', ['PORTER AIRLINES', 'PORTER AIR', 'FLYPORTER', 'PORTERAIRLINES']),
  M('viarail', 'VIA Rail', 'viarail.ca', '#FFC20E', ['VIA RAIL', 'VIARAIL', 'VIA RAIL CANADA']),
  M('ryanair', 'Ryanair', 'ryanair.com', '#073590', ['RYANAIR']),
  M('easyjet', 'easyJet', 'easyjet.com', '#FF6600', ['EASYJET', 'EASYJET.COM']),
  M('deutschebahn', 'Deutsche Bahn', 'bahn.de', '#EC0016', ['DEUTSCHE BAHN', 'DB FERNVERKEHR', 'DB VERTRIEB', 'BAHN.DE', 'DB BAHN']),
  M('octranspo', 'OC Transpo', 'octranspo.com', '#C8102E', ['OC TRANSPO', 'OCTRANSPO']),
  M('presto', 'Presto', 'prestocard.ca', '#4CA74D', ['PRESTO CARD', 'PRESTOCARD', 'PRESTO FARE', 'PRESTO AUTOLOAD', 'PRESTO MOBILE', 'PRESTO ETIK', 'PRESTO TRANSIT']),
  M('gotransit', 'GO Transit', 'gotransit.com', '#00853F', ['GO TRANSIT', 'GOTRANSIT', 'METROLINX', 'UP EXPRESS']),
  M('ttc', 'TTC', 'ttc.ca', '#DA291C', ['TTC', 'TORONTO TRANSIT']),
  M('stm', 'STM', 'stm.info', '#009EE0', ['STM', 'TRANSPORT DE MONTREAL', 'STM.INFO']),
  M('hertz', 'Hertz', 'hertz.com', '#FFD100', ['HERTZ']),
  M('enterprise', 'Enterprise', 'enterprise.com', '#00843D', ['ENTERPRISE RENT', 'ENTERPRISE RAC', 'ENTERPRISE CAR', 'ENTERPRISE RENT-A-CAR']),

  // fuel
  M('petrocanada', 'Petro-Canada', 'petro-canada.ca', '#E31837', ['PETRO-CANADA', 'PETRO CANADA', 'PETROCANADA', 'PETRO CAN', 'PETRO-CAN', 'PETROCAN']),
  M('esso', 'Esso', 'esso.ca', '#E2001A', ['ESSO', 'IMPERIAL OIL']),
  M('shell', 'Shell', 'shell.ca', '#FBCE07', ['SHELL', 'SHELL OIL', 'SHELL CANADA', 'SHELL EASYPAY']),
  M('ultramar', 'Ultramar', 'ultramar.ca', '#00539B', ['ULTRAMAR']),
  M('pioneer', 'Pioneer', 'pioneer.ca', '#ED1C24', ['PIONEER PETROLEUM', 'PIONEER GAS', 'PIONEER ENERGY', 'PIONEER STN', 'PIONEER STATION']),
  M('husky', 'Husky', 'myhusky.ca', '#E31837', ['HUSKY ENERGY', 'HUSKY GAS', 'HUSKY MARKET', 'HUSKY TRAVEL', 'HUSKY CAR WASH', 'HUSKY OIL']),
  M('circlek', 'Circle K', 'circlek.com', '#EE2E24', ['CIRCLE K', 'CIRCLEK', 'COUCHE-TARD', 'COUCHE TARD']),

  // utilities
  M('hydroottawa', 'Hydro Ottawa', 'hydroottawa.com', '#00A3E0', ['HYDRO OTTAWA', 'HYDROOTTAWA']),
  M('hydroone', 'Hydro One', 'hydroone.com', '#0062A9', ['HYDRO ONE', 'HYDROONE']),
  M('torontohydro', 'Toronto Hydro', 'torontohydro.com', '#0061A0', ['TORONTO HYDRO', 'TORONTOHYDRO']),
  M('hydroquebec', 'Hydro-Québec', 'hydroquebec.com', '#1F5199', ['HYDRO-QUEBEC', 'HYDRO QUEBEC', 'HYDRO-QUÉBEC', 'HYDRO QUÉBEC', 'HYDROQUEBEC']),
  M('enbridge', 'Enbridge', 'enbridgegas.com', '#FDB913', ['ENBRIDGE', 'ENBRIDGE GAS']),

  // streaming, software, subscriptions
  M('netflix', 'Netflix', 'netflix.com', '#E50914', ['NETFLIX', 'NETFLIX.COM']),
  M('spotify', 'Spotify', 'spotify.com', '#1DB954', ['SPOTIFY']),
  M('disneyplus', 'Disney+', 'disneyplus.com', '#113CCF', ['DISNEY+', 'DISNEY PLUS', 'DISNEYPLUS', 'DISNEY +']),
  M('crave', 'Crave', 'crave.ca', '#0A2240', ['CRAVE.CA', 'CRAVETV', 'CRAVE TV', 'BELL MEDIA', 'CRAVE STREAMING']),
  M('paramountplus', 'Paramount+', 'paramountplus.com', '#0064FF', ['PARAMOUNT+', 'PARAMOUNT PLUS', 'PARAMOUNTPLUS']),
  M('cineplex', 'Cineplex', 'cineplex.com', '#0B2265', ['CINEPLEX']),
  M('ticketmaster', 'Ticketmaster', 'ticketmaster.ca', '#026CDF', ['TICKETMASTER']),
  M('eventbrite', 'Eventbrite', 'eventbrite.com', '#F05537', ['EVENTBRITE']),
  M('audible', 'Audible', 'audible.ca', '#F8991C', ['AUDIBLE']),
  M('youtube', 'YouTube', 'youtube.com', '#FF0000', ['YOUTUBE', 'YOUTUBEPREMIUM', 'YOUTUBE PREMIUM', 'YOUTUBE TV', 'YOUTUBE MUSIC']),
  M('apple', 'Apple', 'apple.com', '#000000', ['APPLE.COM/BILL', 'APPLE.COM', 'ITUNES', 'APPLE STORE', 'APPLE ONLINE']),
  M('google', 'Google', 'google.com', '#4285F4', ['GOOGLE', 'GOOGLE *', 'GOOGLE PLAY', 'GOOGLE ONE', 'GOOGLE STORAGE', 'GOOGLE CLOUD', 'GOOGLE WORKSPACE', 'GSUITE']),
  M('microsoft', 'Microsoft', 'microsoft.com', '#00A4EF', ['MICROSOFT', 'MSFT', 'XBOX']),
  M('playstation', 'PlayStation', 'playstation.com', '#003791', ['PLAYSTATION', 'PLAYSTATION NETWORK', 'SONY INTERACTIVE']),
  M('nintendo', 'Nintendo', 'nintendo.com', '#E60012', ['NINTENDO']),
  M('steam', 'Steam', 'steampowered.com', '#171A21', ['STEAMGAMES', 'STEAM GAMES', 'STEAMPOWERED', 'STEAM PURCHASE', 'STEAM STORE']),
  M('adobe', 'Adobe', 'adobe.com', '#FA0F00', ['ADOBE']),
  M('dropbox', 'Dropbox', 'dropbox.com', '#0061FF', ['DROPBOX']),
  M('openai', 'OpenAI', 'openai.com', '#10A37F', ['OPENAI', 'CHATGPT']),
  M('anthropic', 'Anthropic', 'anthropic.com', '#D97757', ['ANTHROPIC', 'CLAUDE.AI']),
  M('github', 'GitHub', 'github.com', '#181717', ['GITHUB']),
  M('canva', 'Canva', 'canva.com', '#00C4CC', ['CANVA', 'CANVA.COM']),
  M('zoom', 'Zoom', 'zoom.us', '#2D8CFF', ['ZOOM.US', 'ZOOM VIDEO', 'ZOOM COMMUNICATIONS', 'ZOOM.COM']),
  M('linkedin', 'LinkedIn', 'linkedin.com', '#0A66C2', ['LINKEDIN']),
  M('patreon', 'Patreon', 'patreon.com', '#FF424D', ['PATREON']),
  M('duolingo', 'Duolingo', 'duolingo.com', '#58CC02', ['DUOLINGO']),
  M('goodlife', 'GoodLife Fitness', 'goodlifefitness.com', '#E4002B', ['GOODLIFE', 'GOODLIFE FITNESS', 'GOOD LIFE FITNESS']),
  M('planetfitness', 'Planet Fitness', 'planetfitness.com', '#5C2D91', ['PLANET FITNESS', 'PLANET FIT']),

  // online shopping (marketplaces above Amazon so «AMAZON WHOLE FOODS»-like mixes go right)
  M('amazon', 'Amazon', 'amazon.ca', '#FF9900', ['AMAZON', 'AMZN', 'AMZ MKTP', 'AMZN MKTP', 'AMZN MKTP CA', 'AMAZON.CA', 'AMAZON.COM', 'AMZNMKTPLACE', 'AMAZON MKTPL', 'AMAZON PRIME']),
  M('temu', 'Temu', 'temu.com', '#FB7701', ['TEMU', 'TEMU.COM']),
  M('aliexpress', 'AliExpress', 'aliexpress.com', '#E62E04', ['ALIEXPRESS', 'ALI EXPRESS']),
  M('ebay', 'eBay', 'ebay.com', '#E53238', ['EBAY']),
  M('etsy', 'Etsy', 'etsy.com', '#F1641E', ['ETSY', 'ETSY.COM']),
  M('shein', 'Shein', 'shein.com', '#000000', ['SHEIN', 'SHEIN.COM']),

  // travel, stays
  M('airbnb', 'Airbnb', 'airbnb.com', '#FF5A5F', ['AIRBNB']),
  M('booking', 'Booking.com', 'booking.com', '#003580', ['BOOKING.COM', 'BOOKING COM', 'BOOKINGCOM']),
  M('expedia', 'Expedia', 'expedia.ca', '#191E3B', ['EXPEDIA']),
  M('marriott', 'Marriott', 'marriott.com', '#8B1E2B', ['MARRIOTT']),
  M('hilton', 'Hilton', 'hilton.com', '#104C97', ['HILTON']),

  // alcohol
  M('lcbo', 'LCBO', 'lcbo.com', '#00754A', ['LCBO', 'LCBO/RAO']),
  M('saq', 'SAQ', 'saq.com', '#6E1E3A', ['SAQ', 'SAQ.COM', 'SOCIETE DES ALCOOLS']),
  M('beerstore', 'The Beer Store', 'thebeerstore.ca', '#D41F26', ['BEER STORE', 'THE BEER STORE', 'BEERSTORE']),

  // post, couriers
  M('canadapost', 'Canada Post', 'canadapost-postescanada.ca', '#E3001B', ['CANADA POST', 'CANADAPOST', 'POSTES CANADA', 'POSTESCANADA']),
  M('fedex', 'FedEx', 'fedex.com', '#4D148C', ['FEDEX']),
  M('ups', 'UPS', 'ups.com', '#351C15', ['UPS', 'THE UPS STORE', 'UPS STORE']),
  M('purolator', 'Purolator', 'purolator.com', '#D71920', ['PUROLATOR']),

  // government, insurance
  M('cra', 'Canada Revenue Agency', 'canada.ca', '#D52B1E', ['CANADA REVENUE', 'REVENU CANADA', 'CRA ARC', 'CRA-ARC', 'GST CANADA', 'CANADA GST', 'CANADA CCB', 'CCB CANADA', 'CRA TAX', 'CRA PAYMENT']),
  M('serviceontario', 'ServiceOntario', 'ontario.ca', '#1A5A96', ['SERVICEONTARIO', 'SERVICE ONTARIO']),
  M('intact', 'Intact Insurance', 'intact.ca', '#E31837', ['INTACT INSURANCE', 'INTACT INS', 'INTACT ASSURANCE', 'INTACT FINANCIAL']),

  // payment services (below merchants: «PAYPAL *NETFLIX» stays Netflix)
  M('paypal', 'PayPal', 'paypal.com', '#003087', ['PAYPAL']),
  M('wise', 'Wise', 'wise.com', '#9FE870', ['WISE.COM', 'TRANSFERWISE', 'WISE PAYMENTS', 'WISE CANADA', 'WISE EUROPE', 'WISE US INC']),

  // banks, brokers, cards
  M('td', 'TD', 'td.com', '#008A00', ['TD BANK', 'TD CANADA', 'TD CANADA TRUST', 'TD VISA', 'TD INSURANCE', 'TD DIRECT', 'TD WATERHOUSE', 'TD ATM', 'TD MORTGAGE', 'TD LOAN', 'TD MASTERCARD']),
  M('rbc', 'RBC', 'rbc.com', '#005DAA', ['RBC', 'ROYAL BANK', 'RBC ROYAL BANK']),
  M('scotiabank', 'Scotiabank', 'scotiabank.com', '#EC111A', ['SCOTIABANK', 'SCOTIA BANK', 'SCOTIALINE', 'SCOTIA VISA', 'SCOTIA MORTGAGE', 'SCOTIA ITRADE', 'SCOTIA MOMENTUM']),
  M('bmo', 'BMO', 'bmo.com', '#0079C1', ['BMO', 'BANK OF MONTREAL']),
  M('cibc', 'CIBC', 'cibc.com', '#C41F3E', ['CIBC']),
  M('desjardins', 'Desjardins', 'desjardins.com', '#00874E', ['DESJARDINS']),
  M('tangerine', 'Tangerine', 'tangerine.ca', '#F28500', ['TANGERINE']),
  M('simplii', 'Simplii', 'simplii.com', '#E1007A', ['SIMPLII', 'SIMPLII FINANCIAL']),
  M('eqbank', 'EQ Bank', 'eqbank.ca', '#5A2D82', ['EQ BANK', 'EQBANK', 'EQUITABLE BANK']),
  M('wealthsimple', 'Wealthsimple', 'wealthsimple.com', '#32302F', ['WEALTHSIMPLE']),
  M('questrade', 'Questrade', 'questrade.com', '#0EA34B', ['QUESTRADE']),
  M('amex', 'American Express', 'americanexpress.com', '#006FCF', ['AMERICAN EXPRESS', 'AMEX']),
  M('visa', 'Visa', 'visa.ca', '#1A1F71', ['VISA PAYMENT', 'PAYMENT VISA', 'VISA PMT']),
  M('mastercard', 'Mastercard', 'mastercard.ca', '#EB001B', ['MASTERCARD PAYMENT', 'PAYMENT MASTERCARD', 'MASTERCARD PMT']),
];

module.exports = { MERCHANTS };
