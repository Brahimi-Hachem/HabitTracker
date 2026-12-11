// Built-in food list (local seed data, is_builtin=true, never synced).
//
// IMPORTANT: every kcal / protein / carbs / fat value is an ESTIMATE per typical
// serving (rounded, from common nutrition tables and typical Algerian home portions).
// They are for logging guidance, not clinical accuracy. Users can add their own foods.
//
// Row format: [slug, name, serving label, kcal, protein g, carbs g, fat g, aliases[]]
// Aliases are matched accent-insensitively (see domain/food-match.ts), so write them plain.
// Aliases mix English, French and Algerian names. [CHECK] for CEO, spelling and usage to confirm: gazouz, rouz, mhacha, seksou, sfa, rghaif, atay, qahwa.
import { v5 as uuidv5 } from 'uuid';

/** Fixed namespace so built-in ids are identical on every device (uuid v5 of the slug). */
export const BUILTIN_FOOD_NAMESPACE = '7a4e9c1f-3b2d-4e8a-9c6f-5d1b8e2a7f30';

export interface BuiltinFood {
  slug: string;
  name: string;
  serving: string;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  aliases: string[];
}

type Row = [string, string, string, number, number, number, number, string[]];

const ROWS: Row[] = [
  // ---- Algerian / Maghreb dishes and staples ----
  ['couscous-plain', 'Couscous, plain', '1 plate (200 g cooked)', 224, 8, 46, 1, ['couscous', 'kouskous', 'seksou', 'seksu']],
  ['couscous-lamb', 'Couscous with lamb and vegetables', '1 plate (400 g)', 560, 28, 60, 22, ['couscous lamb', 'couscous agneau', 'couscous mouton']],
  ['couscous-chicken', 'Couscous with chicken and vegetables', '1 plate (400 g)', 480, 30, 60, 14, ['couscous poulet', 'couscous chicken']],
  ['chorba-frik', 'Chorba frik (freekeh soup with lamb)', '1 bowl (400 ml)', 260, 14, 30, 9, ['chorba', 'chorba frik', 'frik', 'frik soup']],
  ['harira', 'Harira (tomato and lentil soup)', '1 bowl (300 ml)', 230, 10, 32, 7, ['harira', 'hrira']],
  ['rechta', 'Rechta (noodles in chicken broth)', '1 plate (350 g)', 380, 18, 52, 11, ['rechta', 'rechta poulet', 'rechta chicken']],
  ['chakhchoukha', 'Chakhchoukha (torn bread with lamb and sauce)', '1 plate (350 g)', 520, 20, 60, 22, ['chakhchoukha', 'chakhchukha']],
  ['tajine-zitoune', 'Tajine zitoune (chicken with olives)', '1 serving (300 g)', 380, 28, 12, 24, ['tajine zitoune', 'tajine zitoun', 'tajine olives', 'tajine aux olives']],
  ['tajine', 'Tajine (meat with vegetables)', '1 serving (300 g)', 400, 30, 18, 22, ['tajine', 'tagine', 'tajin']],
  ['loubia', 'Loubia (white bean stew)', '1 bowl (300 g)', 260, 14, 38, 6, ['loubia', 'lubia', 'white beans', 'haricots blancs']],
  ['adas-soup', 'Lentil soup (chorba adas)', '1 bowl (300 ml)', 210, 12, 30, 4, ['adas', 'chorba adas', 'lentil soup', 'soupe lentilles']],
  ['lentils', 'Lentils, cooked', '1 cup (200 g)', 230, 18, 40, 1, ['lentilles', 'lentils', 'lentil']],
  ['mhadjeb', 'Mhadjeb (stuffed flatbread)', '1 piece (120 g)', 300, 8, 40, 12, ['mhadjeb', 'm hadjeb', 'mhajeb', 'mhajab', 'm hajeb']],
  ['msemen', 'Msemen (layered flatbread)', '1 piece (80 g)', 260, 5, 36, 11, ['msemen', 'msamen', 'rghaif', 'msmen']],
  ['baghrir', 'Baghrir (semolina honeycomb pancake)', '3 pieces (100 g)', 200, 5, 40, 2, ['baghrir', 'beghrir', 'crepe mille trous']],
  ['kesra', 'Kesra (semolina flatbread)', '1 piece (100 g)', 300, 8, 60, 3, ['kesra', 'galette', 'galette semoule', 'semolina bread']],
  ['khobz-eddar', 'Khobz eddar (homemade round bread)', '1 piece (120 g)', 320, 10, 65, 2, ['khobz', 'khobz eddar', 'khobz dar', 'pain maison', 'homemade bread']],
  ['bourek', 'Bourek (fried filo pastry, meat or cheese)', '1 piece (80 g)', 280, 9, 24, 17, ['bourek', 'borek', 'brik', 'brick']],
  ['dolma-mhacha', 'Dolma / mhacha (stuffed vegetables with rice and meat)', '4 pieces (120 g)', 240, 8, 26, 11, ['dolma', 'mhacha', 'mahshi', 'stuffed vegetables']],
  ['merguez', 'Merguez (lamb sausage, grilled)', '2 sausages (100 g)', 300, 15, 2, 26, ['merguez', 'merguaz', 'merguez grilled']],
  ['merguez-sandwich', 'Merguez sandwich (baguette)', '1 sandwich (250 g)', 520, 20, 55, 25, ['sandwich merguez', 'merguez sandwich', 'merguez baguette']],
  ['fricasse', 'Fricasse (Algerian filled bread roll)', '1 fricasse (200 g)', 480, 20, 48, 22, ['fricasse', 'fricassee', 'frica']],
  ['makrout', 'Makrout (semolina date pastry)', '2 pieces (60 g)', 220, 2, 30, 10, ['makrout', 'makroud', 'makrud', 'maqrout']],
  ['zlabia', 'Zlabia (syrup-soaked fried pretzel)', '3 pieces (60 g)', 260, 2, 46, 7, ['zlabia', 'zalabia', 'zlebia', 'zlabiya']],
  ['kalb-el-louz', 'Kalb el louz (almond paste sweet)', '2 pieces (50 g)', 220, 4, 26, 11, ['kalb el louz', 'kalb louz', 'gateau aux amandes']],
  ['chebakia', 'Chebakia (sesame honey cookie)', '3 pieces (60 g)', 260, 4, 40, 10, ['chebakia', 'chebbakia', 'shebakia']],
  ['corne-gazelle', 'Corne de gazelle (almond crescent)', '2 pieces (40 g)', 190, 3, 22, 10, ['corne de gazelle', 'cornes de gazelle', 'gazelle horn']],
  ['ghriba', 'Ghriba (butter cookie)', '2 pieces (40 g)', 200, 3, 24, 11, ['ghriba', 'ghoriba']],
  ['mlaoui', 'Mlaoui (square layered pancake with butter)', '1 piece (60 g)', 220, 4, 28, 10, ['mlaoui', 'mlawi', 'mloui']],
  ['seffa', 'Seffa (sweet vermicelli with butter and cinnamon)', '1 plate (200 g)', 330, 6, 50, 12, ['seffa', 'sfa', 'sweet vermicelli']],
  ['bsissa', 'Bsissa (roasted barley flour with butter and sugar)', '1 bowl (60 g)', 260, 6, 40, 9, ['bsissa', 'bessissa']],
  ['chakchouka', 'Chakchouka (peppers, tomato and eggs)', '1 serving (250 g)', 220, 12, 14, 12, ['chakchouka', 'shakshuka', 'shakshouka']],
  ['berber-omelette', 'Berber omelette (eggs with tomato and onion)', '1 serving (150 g)', 200, 12, 6, 14, ['berber omelette', 'omelette berbere', 'omlette berbere']],
  ['brochettes', 'Chicken brochettes (grilled skewers)', '2 skewers (200 g)', 330, 40, 4, 16, ['brochettes', 'brochette', 'kebab', 'chicken skewers']],
  ['kefta', 'Kefta (spiced meatballs in sauce)', '1 serving (150 g)', 300, 22, 8, 20, ['kefta', 'kofta']],
  ['mechoui', 'Mechoui (roast lamb)', '1 portion (150 g)', 380, 35, 0, 26, ['mechoui', 'mechwi', 'roast lamb']],
  ['mechouia', 'Salade mechouia (grilled pepper and tomato salad)', '1 small bowl (150 g)', 80, 2, 10, 4, ['mechouia', 'salade mechouia']],
  ['zaalouk', 'Zaalouk (cooked eggplant and tomato dip)', '2 tbsp (100 g)', 90, 2, 10, 5, ['zaalouk', 'eggplant dip', 'salade d aubergine']],
  ['hummus', 'Hummus (chickpea dip)', '3 tbsp (100 g)', 170, 6, 14, 10, ['hummus', 'houmous', 'hommos', 'humus']],
  ['sfenj', 'Sfenj (fried ring doughnut)', '1 piece (60 g)', 220, 4, 30, 10, ['sfenj', 'sfenj donut']],
  ['maakouda', 'Maakouda (potato fritter)', '1 piece (80 g)', 200, 4, 20, 12, ['maakouda', 'makouda', 'makoda', 'potato fritter']],
  ['karantika', 'Karantika (chickpea flour cake)', '1 slice (80 g)', 230, 6, 30, 9, ['karantika', 'garantita', 'garantika']],
  ['dates', 'Dates (Deglet Nour)', '3 dates (25 g)', 70, 1, 18, 0.2, ['dates', 'date', 'tmar', 'tmr', 'dattes', 'deglet nour']],
  ['medjool-dates', 'Medjool dates', '2 dates (48 g)', 130, 1, 35, 0.1, ['medjool', 'medjool dates']],
  ['prickly-pear', 'Prickly pear (figue de barbarie)', '2 fruits (200 g)', 85, 1, 20, 0.5, ['figue de barbarie', 'figues de barbarie', 'karmous', 'prickly pear']],
  ['olives', 'Olives (green or black)', '10 olives (40 g)', 50, 0.4, 0.5, 5, ['olives', 'olive', 'zitoune', 'zitoun']],
  ['harissa', 'Harissa paste', '1 tbsp (15 g)', 20, 1, 3, 1, ['harissa', 'harissa paste']],
  ['mint-tea', 'Mint tea with sugar (Algerian style)', '1 glass (150 ml, 2 tsp sugar)', 50, 0, 12, 0, ['mint tea', 'atay', 'the a la menthe']],
  ['tea', 'Tea, plain (no sugar)', '1 cup (200 ml)', 2, 0, 0.5, 0, ['tea', 'black tea', 'green tea', 'the nature']],
  ['coffee-sugar', 'Coffee with sugar', '1 small cup (150 ml)', 20, 0.5, 4, 0.2, ['coffee', 'coffee with sugar', 'qahwa', 'kahwa', 'cafe', 'cafe sucre', 'espresso']],
  ['latte', 'Coffee latte (whole milk)', '1 cup (250 ml)', 120, 7, 10, 5, ['latte', 'cafe au lait', 'cafe creme', 'cappuccino']],
  ['lben', 'Lben (fermented milk drink)', '1 glass (200 ml)', 90, 6, 9, 2, ['lben', 'leben', 'laban', 'lebn', 'buttermilk']],
  ['yogurt-plain', 'Plain yogurt (raib)', '1 pot (125 g)', 75, 5, 7, 2, ['yogurt', 'yaourt', 'yoghurt', 'yaourt nature', 'rayeb', 'raib']],
  ['labneh', 'Labneh', '2 tbsp (30 g)', 60, 2, 1.5, 5, ['labneh', 'labne']],

  // ---- Everyday foods ----
  ['egg', 'Egg, boiled (1 large)', '1 egg (50 g)', 72, 6.3, 0.4, 4.8, ['egg', 'eggs', 'oeuf', 'oeufs', 'boiled egg']],
  ['fried-egg', 'Fried egg (1 large, in oil)', '1 egg', 90, 6, 0.4, 7, ['fried egg', 'oeuf au plat', 'oeuf sur le plat']],
  ['omelette', 'Omelette (2 eggs, 1 tsp oil)', '1 omelette (120 g)', 180, 13, 1.5, 14, ['omelette', 'omelet', 'omlette', 'ommelette']],
  ['bread-white', 'Bread, white baguette', '1 slice (30 g)', 80, 3, 15, 1, ['bread', 'pain', 'baguette', 'slice of bread']],
  ['bread-whole', 'Bread, whole wheat', '1 slice (30 g)', 75, 4, 13, 1, ['whole wheat bread', 'wholemeal bread', 'pain complet']],
  ['pita', 'Pita bread', '1 pita (60 g)', 165, 5, 33, 1, ['pita', 'pita bread', 'pain pita']],
  ['butter', 'Butter', '1 tbsp (14 g)', 100, 0.1, 0, 11.5, ['butter', 'beurre']],
  ['jam', 'Jam', '1 tbsp (20 g)', 50, 0, 13, 0, ['jam', 'confiture']],
  ['honey', 'Honey', '1 tbsp (21 g)', 64, 0, 17, 0, ['honey', 'miel']],
  ['peanut-butter', 'Peanut butter', '1 tbsp (16 g)', 95, 4, 3, 8, ['peanut butter', 'beurre de cacahuete']],
  ['cheese-hard', 'Hard cheese (cheddar, emmental)', '1 slice (20 g)', 80, 5, 0.3, 6.5, ['cheese', 'fromage', 'cheddar', 'emmental']],
  ['feta', 'Feta cheese', '30 g', 80, 4, 1, 6.5, ['feta']],
  ['cornflakes', 'Cornflakes with milk', '1 bowl (40 g cereal + 150 ml milk)', 220, 7, 40, 3, ['cornflakes', 'corn flakes', 'cereal', 'cereals', 'cereales']],
  ['oatmeal', 'Oatmeal, cooked in water', '1 bowl (250 g)', 150, 5, 27, 3, ['oatmeal', 'oats', 'porridge', 'flocons d avoine']],
  ['milk-semi', 'Milk, semi-skimmed', '1 glass (200 ml)', 92, 6.8, 9.6, 3.2, ['milk', 'lait', 'lait demi ecreme']],
  ['milk-whole', 'Milk, whole', '1 glass (200 ml)', 130, 6.6, 9.6, 7.2, ['whole milk', 'lait entier', 'lait complet']],
  ['orange-juice', 'Orange juice', '1 glass (200 ml)', 90, 1.4, 21, 0.4, ['orange juice', 'jus d orange', 'jus orange', 'juice']],
  ['apple', 'Apple', '1 medium (180 g)', 95, 0.5, 25, 0.3, ['apple', 'apples', 'pomme', 'pommes']],
  ['banana', 'Banana', '1 medium (120 g)', 105, 1.3, 27, 0.4, ['banana', 'bananas', 'banane', 'bananes']],
  ['orange', 'Orange', '1 medium (130 g)', 62, 1.2, 15, 0.2, ['orange', 'oranges']],
  ['mandarin', 'Mandarin / clementine', '1 (80 g)', 40, 0.6, 10, 0.2, ['mandarin', 'clementine', 'mandarine', 'clementines']],
  ['grapes', 'Grapes', '1 cup (150 g)', 100, 1, 26, 0.3, ['grapes', 'grape', 'raisin', 'raisins']],
  ['strawberries', 'Strawberries', '1 cup (150 g)', 50, 1, 12, 0.5, ['strawberries', 'strawberry', 'fraises', 'fraise']],
  ['watermelon', 'Watermelon', '1 slice (280 g)', 85, 1.7, 21, 0.2, ['watermelon', 'pasteque']],
  ['melon', 'Melon', '1 slice (150 g)', 50, 1.3, 12, 0.2, ['melon', 'cantaloup']],
  ['peach', 'Peach', '1 medium (150 g)', 60, 1.4, 14, 0.4, ['peach', 'peaches', 'peche', 'peches']],
  ['pear', 'Pear', '1 medium (170 g)', 100, 0.6, 27, 0.2, ['pear', 'pears', 'poire', 'poires']],
  ['kiwi', 'Kiwi', '1 fruit (75 g)', 45, 0.8, 10, 0.4, ['kiwi', 'kiwis']],
  ['pomegranate', 'Pomegranate arils', '1 cup (174 g)', 144, 3, 32, 2, ['pomegranate', 'grenade', 'grenades']],
  ['fig-fresh', 'Fresh fig', '2 figs (100 g)', 74, 0.8, 19, 0.3, ['fig', 'figs', 'figue', 'figues']],
  ['avocado', 'Avocado, half (70 g edible)', '1/2 avocado (70 g)', 110, 1.4, 6, 10, ['avocado', 'avocat']],
  ['tomato', 'Tomato', '1 medium (120 g)', 22, 1, 5, 0.2, ['tomato', 'tomatoes', 'tomate', 'tomates']],
  ['cucumber', 'Cucumber', '1 medium (150 g)', 20, 1, 4, 0.2, ['cucumber', 'concombre']],
  ['carrot', 'Carrot', '1 medium (60 g)', 25, 0.6, 6, 0.1, ['carrot', 'carrots', 'carotte', 'carottes']],
  ['onion', 'Onion', '1 medium (110 g)', 44, 1.2, 10, 0.1, ['onion', 'oignon']],
  ['potato-boiled', 'Potato, boiled', '1 medium (150 g)', 130, 3, 30, 0.2, ['potato', 'potatoes', 'boiled potato', 'pomme de terre', 'patate']],
  ['fries', 'French fries, medium portion', '1 portion (110 g)', 340, 4, 44, 16, ['fries', 'french fries', 'frites', 'patates frites']],
  ['green-salad', 'Green salad, plain', '1 bowl (100 g)', 20, 1.3, 3.5, 0.2, ['salad', 'salade', 'green salad', 'salade verte']],
  ['spinach', 'Spinach, cooked', '1 cup (180 g)', 40, 5, 7, 0.5, ['spinach', 'epinards', 'epinard']],
  ['broccoli', 'Broccoli, cooked', '1 cup (150 g)', 50, 4, 10, 0.6, ['broccoli', 'brocoli']],
  ['soup-vegetable', 'Vegetable soup', '1 bowl (250 ml)', 100, 3, 14, 3, ['soup', 'soupe', 'vegetable soup', 'soupe legumes']],
  ['chicken-breast', 'Chicken breast, grilled', '150 g cooked', 250, 46, 0, 5.5, ['chicken', 'chicken breast', 'poulet', 'blanc de poulet', 'grilled chicken']],
  ['chicken-leg', 'Roast chicken leg with skin', '1 leg (150 g)', 300, 36, 0, 17, ['chicken leg', 'cuisse de poulet', 'poulet roti', 'roast chicken']],
  ['beef-steak', 'Beef steak, lean', '150 g cooked', 290, 40, 0, 14, ['beef', 'steak', 'beef steak', 'viande de boeuf', 'boeuf']],
  ['minced-beef', 'Minced beef, cooked', '100 g', 250, 26, 0, 16, ['minced beef', 'ground beef', 'hachis', 'viande hachee']],
  ['lamb', 'Lamb, roasted', '100 g', 250, 26, 0, 16, ['lamb', 'agneau', 'mouton']],
  ['turkey', 'Turkey breast, grilled', '150 g', 200, 45, 0, 1.5, ['turkey', 'dinde']],
  ['fish-grilled', 'Fish, grilled (sea bream)', '150 g', 180, 33, 0, 5, ['fish', 'poisson', 'dorade', 'poisson grille']],
  ['salmon', 'Salmon, grilled', '150 g', 310, 33, 0, 19, ['salmon', 'saumon']],
  ['tuna-can', 'Tuna, canned in water', '1 can (100 g drained)', 110, 25, 0, 1, ['tuna', 'thon', 'tuna can']],
  ['sardines-can', 'Sardines, canned in oil', '1 can (100 g)', 210, 25, 0, 11, ['sardines', 'sardine', 'sardines en boite']],
  ['shrimp', 'Shrimp, cooked', '100 g', 100, 24, 0, 0.5, ['shrimp', 'prawns', 'crevettes', 'gambas']],
  ['tofu', 'Tofu, firm', '100 g', 76, 8, 2, 4.8, ['tofu']],
  ['chickpeas', 'Chickpeas, cooked', '1 cup (160 g)', 270, 15, 45, 4, ['chickpeas', 'chickpea', 'pois chiches']],
  ['peanuts', 'Peanuts', '1 handful (30 g)', 170, 7, 5, 14, ['peanuts', 'peanut', 'cacahuetes', 'cacahuete']],
  ['almonds', 'Almonds', '1 handful (30 g)', 175, 6, 6, 15, ['almonds', 'almond', 'amandes', 'amande']],
  ['walnuts', 'Walnuts', '1 handful (30 g)', 195, 4.6, 4, 19, ['walnuts', 'noix']],
  ['chocolate-milk', 'Milk chocolate bar', '1 bar (40 g)', 215, 2.8, 24, 12, ['chocolate', 'chocolat', 'milk chocolate', 'chocolat au lait']],
  ['chocolate-dark', 'Dark chocolate 70%', '2 squares (20 g)', 110, 1.6, 8, 8, ['dark chocolate', 'chocolat noir']],
  ['biscuits', 'Biscuits (cookies)', '2 biscuits (30 g)', 140, 2, 19, 6.5, ['biscuit', 'biscuits', 'cookie', 'cookies', 'gateau sec']],
  ['cake', 'Sponge cake', '1 slice (80 g)', 300, 5, 48, 10, ['cake', 'gateau', 'sponge cake']],
  ['croissant', 'Croissant', '1 piece (60 g)', 230, 4.6, 26, 12, ['croissant', 'croissants']],
  ['ice-cream', 'Ice cream', '1 scoop (60 g)', 130, 2, 15, 7, ['ice cream', 'glace', 'creme glacee']],
  ['crisps', 'Potato crisps', '1 small bag (30 g)', 160, 2, 15, 10, ['crisps', 'potato chips', 'chips']],
  ['pizza', 'Pizza, cheese (1 slice)', '1 slice (100 g)', 270, 11, 33, 10, ['pizza', 'pizza slice']],
  ['burger', 'Hamburger, fast food', '1 burger (200 g)', 500, 25, 40, 26, ['burger', 'hamburger', 'cheeseburger']],
  ['pasta', 'Pasta, cooked', '1 cup (140 g)', 220, 8, 43, 1.3, ['pasta', 'pates', 'pate', 'spaghetti', 'macaroni']],
  ['rice', 'White rice, cooked', '1 cup (150 g)', 195, 4, 43, 0.4, ['rice', 'riz', 'white rice', 'rouz']],
  ['quinoa', 'Quinoa, cooked', '1 cup (185 g)', 220, 8, 39, 3.5, ['quinoa']],
  ['bulgur', 'Bulgur, cooked', '1 cup (182 g)', 151, 6, 34, 0.4, ['bulgur', 'boulgour', 'bourghol']],
  ['cola', 'Cola, regular can', '1 can (330 ml)', 139, 0, 35, 0, ['cola', 'coca', 'coca cola', 'soda', 'gazouz', 'soft drink', 'pepsi']],
  ['cola-diet', 'Diet cola, can', '1 can (330 ml)', 1, 0, 0, 0, ['diet cola', 'coca zero', 'coca light', 'diet coke']],
  ['orange-soda', 'Orange soda, can', '1 can (330 ml)', 150, 0, 38, 0, ['fanta', 'orangina', 'orange soda']],
  ['energy-drink', 'Energy drink, can', '1 can (250 ml)', 110, 1, 27, 0, ['energy drink', 'red bull']],
  ['water', 'Water', '1 glass (200 ml)', 0, 0, 0, 0, ['water', 'eau']],
  ['sugar', 'Sugar', '1 tsp (4 g)', 16, 0, 4, 0, ['sugar', 'sucre']],
  ['olive-oil', 'Olive oil', '1 tbsp (13.5 g)', 119, 0, 0, 13.5, ['olive oil', 'huile d olive', 'huile']],
  ['vegetable-oil', 'Vegetable oil', '1 tbsp (13.6 g)', 120, 0, 0, 13.6, ['vegetable oil', 'oil', 'huile vegetale', 'huile de tournesol']],
  ['mayonnaise', 'Mayonnaise', '1 tbsp (14 g)', 100, 0.1, 0.6, 11, ['mayonnaise', 'mayo']],
  ['ketchup', 'Ketchup', '1 tbsp (17 g)', 20, 0.2, 5, 0, ['ketchup', 'tomato ketchup']],
  ['hot-chocolate', 'Hot chocolate with milk', '1 cup (250 ml)', 210, 8, 30, 7, ['hot chocolate', 'chocolat chaud', 'cocoa']],
  ['smoothie', 'Fruit smoothie', '1 glass (300 ml)', 250, 4, 52, 2, ['smoothie', 'fruit smoothie']],
  ['popcorn', 'Popcorn, air-popped', '3 cups (24 g)', 90, 3, 18, 1, ['popcorn', 'pop corn']],
  ['pancake', 'Pancake (plain)', '1 pancake (40 g)', 90, 2.5, 13, 3, ['pancake', 'pancakes', 'crepe', 'crepes']],
  ['sandwich-tuna', 'Tuna sandwich', '1 baguette sandwich (200 g)', 420, 22, 50, 14, ['tuna sandwich', 'sandwich thon', 'sandwich au thon']],
  ['sandwich-chicken', 'Chicken sandwich', '1 baguette sandwich (200 g)', 420, 25, 48, 13, ['chicken sandwich', 'sandwich poulet', 'sandwich au poulet']],
  ['shawarma', 'Chicken shawarma wrap', '1 wrap (250 g)', 480, 28, 50, 18, ['shawarma', 'shawerma', 'chawarma']],
];

export const BUILTIN_FOODS: BuiltinFood[] = ROWS.map(([slug, name, serving, kcal, protein_g, carbs_g, fat_g, aliases]) => ({
  slug,
  name,
  serving,
  kcal,
  protein_g,
  carbs_g,
  fat_g,
  aliases,
}));

/** Stable local id for a built-in food (same on every device, so food_entries.food_id resolves). */
export function builtinFoodId(slug: string): string {
  return uuidv5(slug, BUILTIN_FOOD_NAMESPACE);
}
