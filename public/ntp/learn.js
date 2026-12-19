/*
 * Nimbus Math study tools, loaded by math.js. Everything here is original content.
 *
 *   guide()          Ask tab: names the method and theorem for a problem, shows a worked example with different
 *                    numbers, gives hints one step at a time and checks the student's answer. It never shows the
 *                    final answer to the student's own problem.
 *   mountLibrary()   Methods tab: searchable library of methods, formulas and theorems.
 *   mountPractice()  Practice tab: questions in the style of district benchmarks and state tests, by grade and
 *                    Common Core standard, plus 10-question multiple-choice practice tests.
 *   mountCards()     Flashcards tab.
 *
 * The math engine is passed in (createLearn(E, host)) instead of imported, so this file never loads a second copy.
 */

/* ------------------------------------------------------------------ helpers */
const R = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = a => a[Math.floor(Math.random() * a.length)];
const nz = (a, b) => { let v; do v = R(a, b); while (v === 0); return v; };
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
const n_ = v => (v < 0 ? '−' + Math.abs(v) : String(v));
const r2 = v => Math.round(v * 100) / 100;
const dec = v => n_(r2(v));
const frac = (n, d) => { if (d < 0) { n = -n; d = -d; } const g = gcd(n, d) || 1; n /= g; d /= g; return d === 1 ? n_(n) : n_(n) + '/' + d; };
const term = (a, v = 'x') => (a === 1 ? v : a === -1 ? '−' + v : n_(a) + v);
const pm = (a, v = '') => (a === 0 ? '' : (a < 0 ? ' − ' : ' + ') + (v && Math.abs(a) === 1 ? v : Math.abs(a) + v));
const money = v => '$' + v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };
const sup = v => String(v).split('').map(c => SUP[c] || c).join('');
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const isPrime = n => { if (n < 2 || n % 1) return false; for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; };
const factorsOf = n => { const f = []; for (let i = 1; i <= n; i++) if (n % i === 0) f.push(i); return f; };

/* ------------------------------------------------------------------ methods and theorems */
export const AREAS = ['Numbers & operations', 'Fractions & decimals', 'Ratios & percents', 'Expressions & equations',
  'Linear relationships', 'Exponents & radicals', 'Quadratics & polynomials', 'Geometry', 'Trigonometry',
  'Statistics & probability', 'Calculus'];
const A = AREAS;
const m = (id, area, name, keys, sum, formula, steps, ex, tip = '') => ({ id, area, name, keys, sum, formula, steps, ex, tip });
const ex = (q, l, a) => ({ q, l, a });

export const METHODS = [
  m('order-of-operations', A[0], 'Order of operations', 'pemdas gemdas bodmas order operations parentheses evaluate simplify calculate arithmetic',
    'Work out an expression in an agreed order, so everyone gets the same answer.',
    'Parentheses → Exponents → Multiply / Divide (left to right) → Add / Subtract (left to right)',
    ['Work inside parentheses and other grouping symbols first.', 'Evaluate exponents and roots.', 'Multiply and divide from left to right, whichever comes first.', 'Add and subtract from left to right, whichever comes first.'],
    ex('8 + 2 × (5 − 1)²', [['Parentheses', '5 − 1 = 4'], ['Exponent', '4² = 16'], ['Multiply', '2 × 16 = 32'], ['Add', '8 + 32 = 40']], '40'),
    'Multiplication does not always come before division: go left to right. 12 ÷ 3 × 2 = 8, not 2.'),
  m('integer-rules', A[0], 'Integer rules', 'integers negative positive signs add subtract multiply divide opposite',
    'Rules for adding, subtracting, multiplying and dividing positive and negative numbers.',
    'a − (−b) = a + b  ·  (−)(−) = +  ·  (−)(+) = −',
    ['Adding numbers with the same sign: add their sizes and keep the sign.', 'Adding numbers with different signs: subtract the sizes and keep the sign of the larger one.', 'Subtracting a number is the same as adding its opposite.', 'Multiplying or dividing: same signs give a positive, different signs give a negative.'],
    ex('−7 − (−12) + (−3) × 4', [['Multiply first', '(−3) × 4 = −12'], ['Subtracting a negative is adding', '−7 + 12 = 5'], ['Add', '5 + (−12) = −7']], '−7'),
    'Count the negative signs in a product: an even number of them gives a positive result.'),
  m('prime-factorization', A[0], 'Prime factorization (factor tree)', 'prime factorization factor tree factors ladder fundamental theorem arithmetic',
    'Write a whole number as a product of primes. The Fundamental Theorem of Arithmetic says there is exactly one way.',
    'n = p₁ᵃ × p₂ᵇ × …',
    ['Divide by the smallest prime that goes in evenly (2, 3, 5, 7, …).', 'Keep dividing the result by primes until you reach 1.', 'Write the primes you divided by as a product, using exponents for repeats.'],
    ex('Factor 84', [['Divide by 2', '84 ÷ 2 = 42'], ['Divide by 2', '42 ÷ 2 = 21'], ['Divide by 3', '21 ÷ 3 = 7'], ['7 is prime', '84 = 2² × 3 × 7']], '2² × 3 × 7'),
    'Check by multiplying the primes back together.'),
  m('prime-test', A[0], 'Testing for a prime', 'prime composite is it prime test divisible',
    'A whole number greater than 1 is prime if no whole number other than 1 and itself divides it.',
    'Only test primes p with p ≤ √n',
    ['Estimate √n.', 'Try dividing n by each prime up to √n.', 'If none divides evenly, n is prime. If one does, n is composite.'],
    ex('Is 91 prime?', [['√91 is a little more than 9', 'test 2, 3, 5 and 7'], ['7 divides it', '91 = 7 × 13']], 'Not prime'),
    '1 is neither prime nor composite, and 2 is the only even prime.'),
  m('divisibility', A[0], 'Divisibility rules', 'divisibility divisible rules digit sum',
    'Quick tests that tell you whether one number divides another, without dividing.',
    '2: last digit even · 3: digit sum divisible by 3 · 4: last two digits divisible by 4 · 5: ends in 0 or 5 · 6: passes 2 and 3 · 9: digit sum divisible by 9 · 10: ends in 0',
    ['Pick the rule for the divisor.', 'Apply it to the digits of the number.', 'For 6, 12 or 15, combine rules (6 means it passes both 2 and 3).'],
    ex('Is 1,452 divisible by 3? By 4?', [['Digit sum', '1 + 4 + 5 + 2 = 12, divisible by 3'], ['Last two digits', '52 ÷ 4 = 13']], 'Yes, and yes')),
  m('euclid', A[0], 'Greatest common factor (Euclid’s algorithm)', 'gcd gcf greatest common factor divisor euclid euclidean algorithm',
    'The largest number that divides two numbers. Euclid’s algorithm finds it with a few divisions.',
    'GCD(a, b) = GCD(b, remainder of a ÷ b), until the remainder is 0',
    ['Divide the larger number by the smaller one and note the remainder.', 'Replace the pair with (the smaller number, the remainder).', 'Repeat until the remainder is 0. The last non-zero remainder is the GCD.'],
    ex('GCD(84, 36)', [['84 = 2 × 36 + 12', 'remainder 12'], ['36 = 3 × 12 + 0', 'remainder 0']], '12'),
    'You can also list the prime factors and multiply the ones both numbers share.'),
  m('lcm', A[0], 'Least common multiple', 'lcm least common multiple lowest common denominator lcd',
    'The smallest number that both numbers divide into. It gives the least common denominator.',
    'LCM(a, b) = a × b ÷ GCD(a, b)',
    ['Find the GCD of the two numbers.', 'Multiply the two numbers.', 'Divide the product by the GCD.'],
    ex('LCM(8, 12)', [['GCD(8, 12)', '4'], ['8 × 12 ÷ 4', '96 ÷ 4 = 24']], '24')),
  m('simplify-fractions', A[1], 'Simplifying fractions', 'simplify reduce fraction lowest terms simplest form',
    'Divide the numerator and denominator by their greatest common factor.',
    'a/b = (a ÷ g)/(b ÷ g), where g = GCD(a, b)',
    ['Find the GCD of the numerator and the denominator.', 'Divide both by it.', 'Check that the new numerator and denominator share no factor except 1.'],
    ex('Simplify 42/56', [['GCD(42, 56)', '14'], ['Divide both by 14', '3/4']], '3/4')),
  m('adding-fractions', A[1], 'Adding and subtracting fractions', 'add subtract fractions common denominator unlike denominators sum difference',
    'Rewrite the fractions with a common denominator, then combine the numerators.',
    'a/b + c/d = (ad + bc)/bd',
    ['Find a common denominator (the LCM of the denominators is the smallest one).', 'Rewrite each fraction with that denominator.', 'Add or subtract the numerators and keep the denominator.', 'Simplify.'],
    ex('2/3 + 1/4', [['Common denominator', '12'], ['Rewrite', '8/12 + 3/12'], ['Add the numerators', '11/12']], '11/12'),
    'Never add the denominators: 1/2 + 1/2 is 1, not 2/4.'),
  m('multiplying-fractions', A[1], 'Multiplying fractions', 'multiply fractions times product of fractions',
    'Multiply the numerators together and the denominators together.',
    'a/b × c/d = ac/bd',
    ['Cancel any factor shared by a numerator and a denominator (optional, keeps numbers small).', 'Multiply the numerators.', 'Multiply the denominators.', 'Simplify.'],
    ex('3/4 × 8/9', [['Cancel 4 with 8 and 3 with 9', '1/1 × 2/3'], ['Multiply', '2/3']], '2/3'),
    'Turn mixed numbers into improper fractions first.'),
  m('dividing-fractions', A[1], 'Dividing fractions (keep, change, flip)', 'divide fractions division reciprocal keep change flip kcf',
    'Dividing by a fraction is the same as multiplying by its reciprocal.',
    'a/b ÷ c/d = a/b × d/c',
    ['Keep the first fraction.', 'Change ÷ to ×.', 'Flip the second fraction (use its reciprocal).', 'Multiply and simplify.'],
    ex('2/5 ÷ 3/10', [['Keep, change, flip', '2/5 × 10/3'], ['Multiply', '20/15'], ['Simplify', '4/3']], '4/3'),
    'Flip only the second fraction, the one you are dividing by.'),
  m('fdp', A[1], 'Fractions, decimals and percents', 'convert conversion fraction decimal percent',
    'The same amount written three ways.',
    'fraction → decimal: divide  ·  decimal → percent: × 100  ·  percent → decimal: ÷ 100',
    ['Fraction to decimal: divide the numerator by the denominator.', 'Decimal to percent: multiply by 100 (move the point two places right).', 'Percent to fraction: write it over 100 and simplify.'],
    ex('Write 3/8 as a decimal and a percent', [['3 ÷ 8', '0.375'], ['× 100', '37.5%']], '0.375 = 37.5%')),
  m('percent-of', A[2], 'Percent of a number', 'percent of a number find percent percentage',
    'Change the percent to a decimal and multiply.',
    'p% of n = (p ÷ 100) × n',
    ['Write the percent as a decimal (divide by 100).', 'Multiply it by the number.'],
    ex('35% of 60', [['35% as a decimal', '0.35'], ['Multiply', '0.35 × 60 = 21']], '21'),
    '10% of a number is the number ÷ 10. You can build other percents from it.'),
  m('percent-what', A[2], 'What percent one number is of another', 'what percent is part whole percentage',
    'Divide the part by the whole, then multiply by 100.',
    'percent = part ÷ whole × 100',
    ['Identify the part (usually next to “is”) and the whole (usually after “of”).', 'Divide the part by the whole.', 'Multiply by 100 and add the % sign.'],
    ex('18 is what percent of 72?', [['Part ÷ whole', '18 ÷ 72 = 0.25'], ['× 100', '25%']], '25%')),
  m('percent-whole', A[2], 'Finding the whole from a percent', 'percent of what whole original number',
    'If p% of a number is the part, divide the part by the percent written as a decimal.',
    'whole = part ÷ (p ÷ 100)',
    ['Write the equation (p ÷ 100) × n = part.', 'Divide the part by the decimal form of the percent.'],
    ex('30 is 40% of what number?', [['Equation', '0.4 × n = 30'], ['Divide', 'n = 30 ÷ 0.4 = 75']], '75')),
  m('percent-change', A[2], 'Percent increase and decrease', 'percent change increase decrease',
    'Compare the change with the starting value.',
    'percent change = (new − old) ÷ old × 100',
    ['Find the change: new − old.', 'Divide by the original (old) value.', 'Multiply by 100. A positive result is an increase, a negative one a decrease.'],
    ex('A price goes from $40 to $46', [['Change', '46 − 40 = 6'], ['Divide by the original', '6 ÷ 40 = 0.15'], ['× 100', '15% increase']], '15% increase'),
    'Always divide by the original amount, not the new one.'),
  m('discount', A[2], 'Discounts, tax, tips and markups', 'discount sale price tax tip markup',
    'Multiply by (1 − rate) for a discount, or by (1 + rate) for tax, a tip or a markup.',
    'sale price = price × (1 − r)  ·  total = price × (1 + r)',
    ['Write the rate as a decimal.', 'For a discount subtract it from 1. For tax, a tip or a markup add it to 1.', 'Multiply the price by that number.'],
    ex('$80 jacket, 25% off', [['1 − 0.25', '0.75'], ['80 × 0.75', '$60']], '$60')),
  m('proportions', A[2], 'Proportions (cross multiplication)', 'proportion ratio cross multiply cross product equivalent ratios scale drawing',
    'Two equal ratios. Their cross products are equal.',
    'a/b = c/d  ⇔  a × d = b × c',
    ['Set up the two ratios with matching units in matching positions.', 'Cross multiply.', 'Solve the equation you get.'],
    ex('3/5 = x/40', [['Cross multiply', '5x = 120'], ['Divide by 5', 'x = 24']], 'x = 24')),
  m('unit-rate', A[2], 'Unit rate', 'unit rate per unit price speed rate per hour',
    'How much for one unit: divide the total by the number of units.',
    'unit rate = total ÷ number of units',
    ['Decide what “per one” means here (per item, per hour, per mile).', 'Divide the total by the number of units.'],
    ex('$7.50 for 6 pens', [['7.50 ÷ 6', '1.25']], '$1.25 per pen')),
  m('simple-interest', A[2], 'Simple interest', 'simple interest principal rate time',
    'Interest paid only on the starting amount.',
    'I = P × r × t',
    ['Write the rate as a decimal.', 'Make sure the time is in years.', 'Multiply P × r × t. Add P if you need the total.'],
    ex('$600 at 4% for 3 years', [['600 × 0.04 × 3', '72']], '$72 interest, $672 total')),
  m('compound-growth', A[2], 'Exponential growth and compound interest', 'compound interest exponential growth decay',
    'Growth (or decay) by the same percent each period.',
    'A = P(1 + r)ᵗ  ·  decay: A = P(1 − r)ᵗ',
    ['Write the rate as a decimal.', 'Add it to 1 for growth, or subtract it from 1 for decay.', 'Raise that to the number of periods, then multiply by the starting amount.'],
    ex('$1,000 at 5% for 3 years', [['1000 × 1.05³', '1000 × 1.157625'], ['', '1157.63']], '$1,157.63')),
  m('evaluate-expression', A[3], 'Evaluating expressions (substitution)', 'evaluate substitute plug in expression value variable',
    'Replace each variable with its value, then use the order of operations.',
    '',
    ['Rewrite the expression with the value, in parentheses, wherever the variable was.', 'Simplify using the order of operations.'],
    ex('3x² − 2x when x = −2', [['Substitute', '3(−2)² − 2(−2)'], ['Exponent first', '3(4) + 4'], ['Simplify', '16']], '16'),
    'Use parentheses when you substitute a negative: (−2)² = 4, but −2² = −4.'),
  m('distributive', A[3], 'Distributive property and like terms', 'distributive property combine like terms simplify expression',
    'Multiply the outside term by every term inside, then combine like terms.',
    'a(b + c) = ab + ac',
    ['Multiply the factor outside by each term inside the parentheses.', 'Group terms with the same variable and power.', 'Add their coefficients.'],
    ex('3(2x − 4) + 5x', [['Distribute', '6x − 12 + 5x'], ['Combine like terms', '11x − 12']], '11x − 12'),
    'A minus sign in front of parentheses changes the sign of every term inside.'),
  m('two-step', A[3], 'Solving equations (inverse operations)', 'solve equation linear one step two step multi step inverse operations isolate variable',
    'Undo what was done to x, in reverse order, doing the same thing to both sides.',
    'ax + b = c  →  x = (c − b) ÷ a',
    ['Simplify each side (distribute, combine like terms).', 'Undo addition or subtraction: do the opposite to both sides.', 'Undo multiplication or division: do the opposite to both sides.', 'Check by substituting your answer into the original equation.'],
    ex('4x − 7 = 21', [['Add 7 to both sides', '4x = 28'], ['Divide both sides by 4', 'x = 7'], ['Check', '4(7) − 7 = 21 ✓']], 'x = 7'),
    'Whatever you do to one side, do to the other.'),
  m('both-sides', A[3], 'Variables on both sides', 'variables both sides equation',
    'Collect the x-terms on one side and the numbers on the other.',
    'ax + b = cx + d  →  x = (d − b) ÷ (a − c)',
    ['Subtract the smaller x-term from both sides.', 'Move the constant terms to the other side.', 'Divide by the coefficient of x.', 'If x disappears: a true statement means infinitely many solutions, a false one means no solution.'],
    ex('5x + 3 = 2x + 18', [['Subtract 2x', '3x + 3 = 18'], ['Subtract 3', '3x = 15'], ['Divide by 3', 'x = 5']], 'x = 5')),
  m('inequalities', A[3], 'Solving inequalities', 'inequality inequalities greater less than flip sign number line',
    'Solve like an equation, but flip the sign whenever you multiply or divide by a negative.',
    'if a < b and k < 0, then ka > kb',
    ['Use inverse operations as you would with an equation.', 'If you multiply or divide both sides by a negative number, reverse the inequality sign.', 'On a number line, use an open circle for < or > and a closed circle for ≤ or ≥.'],
    ex('−3x + 4 > 19', [['Subtract 4', '−3x > 15'], ['Divide by −3 and flip', 'x < −5']], 'x < −5')),
  m('systems', A[4], 'Systems of equations', 'system of equations simultaneous substitution elimination two equations intersection',
    'Find the (x, y) that makes both equations true: the point where the two lines cross.',
    'Elimination: add or subtract the equations so one variable cancels',
    ['Line up the equations (x-terms, y-terms, constants).', 'If needed, multiply one or both equations so a variable has opposite coefficients.', 'Add the equations to eliminate it, then solve for the other variable.', 'Substitute back to find the second variable. Check in both equations.'],
    ex('x + y = 10 and x − y = 4', [['Add the equations', '2x = 14'], ['Solve', 'x = 7'], ['Substitute', '7 + y = 10, so y = 3']], '(7, 3)'),
    'Substitution is quicker when one variable is already alone, like y = 2x + 1.'),
  m('slope', A[4], 'Slope from two points', 'slope rise over run rate of change gradient two points steepness',
    'How steep a line is: the change in y for each change in x.',
    'm = (y₂ − y₁) ÷ (x₂ − x₁)',
    ['Label the points (x₁, y₁) and (x₂, y₂).', 'Subtract the y-values (the rise).', 'Subtract the x-values in the same order (the run).', 'Divide the rise by the run and simplify.'],
    ex('(1, 2) and (4, 11)', [['Rise', '11 − 2 = 9'], ['Run', '4 − 1 = 3'], ['Divide', '9 ÷ 3 = 3']], 'm = 3'),
    'Horizontal lines have slope 0. Vertical lines have an undefined slope.'),
  m('line-equation', A[4], 'Slope-intercept and point-slope form', 'slope intercept y=mx+b equation of a line point slope form graph line y intercept',
    'Write the equation of a line from its slope and one point.',
    'y = mx + b  ·  y − y₁ = m(x − x₁)',
    ['Find the slope m.', 'Use a point: substitute it into y = mx + b and solve for b, or use point-slope form.', 'Write the equation as y = mx + b.'],
    ex('Line with slope 2 through (3, 1)', [['1 = 2(3) + b', 'b = −5'], ['Equation', 'y = 2x − 5']], 'y = 2x − 5'),
    'b is where the line crosses the y-axis, where x = 0.'),
  m('functions', A[4], 'Function notation', 'function f(x) notation evaluate input output domain range',
    'f(x) is the output when the input is x. To evaluate, substitute the input.',
    'f(a): replace every x with a',
    ['Rewrite the rule with parentheses where each x was.', 'Put the input inside the parentheses.', 'Simplify.'],
    ex('f(x) = x² − 3x, find f(−2)', [['Substitute', '(−2)² − 3(−2)'], ['Simplify', '4 + 6 = 10']], 'f(−2) = 10')),
  m('exponent-rules', A[5], 'Exponent rules', 'exponent rules laws powers product quotient power zero negative exponent',
    'Shortcuts for multiplying, dividing and raising powers with the same base.',
    'aᵐ·aⁿ = aᵐ⁺ⁿ  ·  aᵐ ÷ aⁿ = aᵐ⁻ⁿ  ·  (aᵐ)ⁿ = aᵐⁿ  ·  a⁰ = 1  ·  a⁻ⁿ = 1/aⁿ',
    ['Check that the bases are the same.', 'Multiplying: add the exponents. Dividing: subtract them.', 'Power of a power: multiply the exponents.', 'A negative exponent means the reciprocal.'],
    ex('2³ × 2⁴ ÷ 2⁵', [['Add the exponents', '2³⁺⁴ = 2⁷'], ['Subtract the exponents', '2⁷⁻⁵ = 2²'], ['Evaluate', '4']], '4'),
    '(a + b)² is not a² + b².'),
  m('scientific-notation', A[5], 'Scientific notation', 'scientific notation powers of ten large small numbers',
    'Write a number as a × 10ⁿ with 1 ≤ a < 10.',
    'a × 10ⁿ, where 1 ≤ a < 10',
    ['Move the decimal point so exactly one non-zero digit is in front of it.', 'Count the places you moved: that is n.', 'n is positive for large numbers and negative for numbers less than 1.', 'To multiply, multiply the a-parts and add the exponents.'],
    ex('0.000452', [['Move the point 4 places right', '4.52'], ['Write the power', '4.52 × 10⁻⁴']], '4.52 × 10⁻⁴')),
  m('simplify-radicals', A[5], 'Simplifying square roots', 'simplify square root radical sqrt perfect square cube root',
    'Take perfect-square factors out of the root.',
    '√(a² × b) = a√b',
    ['Find the largest perfect square that divides the number (4, 9, 16, 25, 36, …).', 'Write the number as that square times what is left.', 'Take the square root of the perfect square outside the root.'],
    ex('√50', [['50 = 25 × 2', '√25 × √2'], ['√25 = 5', '5√2']], '5√2')),
  m('foil', A[6], 'Multiplying binomials (FOIL)', 'foil expand multiply binomials first outer inner last',
    'Multiply every term of the first binomial by every term of the second.',
    '(a + b)(c + d) = ac + ad + bc + bd',
    ['First: multiply the first terms.', 'Outer: multiply the outside terms.', 'Inner: multiply the inside terms.', 'Last: multiply the last terms, then combine like terms.'],
    ex('(x + 4)(x − 3)', [['First, outer, inner, last', 'x² − 3x + 4x − 12'], ['Combine', 'x² + x − 12']], 'x² + x − 12'),
    'Special products: (a + b)² = a² + 2ab + b² and (a + b)(a − b) = a² − b².'),
  m('factoring-quadratics', A[6], 'Factoring quadratics', 'factor factoring quadratic trinomial two numbers multiply add',
    'For x² + bx + c, find two numbers that multiply to c and add to b.',
    'x² + bx + c = (x + p)(x + q), where p × q = c and p + q = b',
    ['Take out any common factor first.', 'List the factor pairs of c.', 'Pick the pair that adds to b (watch the signs).', 'Write (x + p)(x + q). To solve = 0, set each factor equal to 0.'],
    ex('x² − 7x + 12 = 0', [['Multiply to 12, add to −7', '−3 and −4'], ['Factor', '(x − 3)(x − 4) = 0'], ['Zero product property', 'x = 3 or x = 4']], 'x = 3 or x = 4'),
    'Check by multiplying your factors back out.'),
  m('zero-product', A[6], 'Zero product property', 'zero product property factors equal zero',
    'If a product equals 0, at least one of the factors is 0.',
    'a × b = 0  ⇒  a = 0 or b = 0',
    ['Get 0 alone on one side of the equation.', 'Factor the other side completely.', 'Set each factor equal to 0 and solve each small equation.'],
    ex('x(2x − 6) = 0', [['Set each factor to 0', 'x = 0 or 2x − 6 = 0'], ['Solve', 'x = 0 or x = 3']], 'x = 0 or x = 3'),
    'Never divide both sides by x: you would lose the solution x = 0.'),
  m('quadratic-formula', A[6], 'Quadratic formula', 'quadratic formula solve quadratic equation',
    'Solves any quadratic equation ax² + bx + c = 0.',
    'x = (−b ± √(b² − 4ac)) ÷ 2a',
    ['Write the equation as ax² + bx + c = 0.', 'Identify a, b and c, including their signs.', 'Work out the discriminant b² − 4ac.', 'Substitute into the formula and simplify both the + and the − version.'],
    ex('2x² + 3x − 2 = 0', [['Identify', 'a = 2, b = 3, c = −2'], ['Discriminant', '9 − 4(2)(−2) = 25'], ['Formula', 'x = (−3 ± 5) ÷ 4'], ['Split', 'x = 1/2 or x = −2']], 'x = 1/2 or x = −2'),
    'Put b in parentheses when you square it: (−3)² = 9.'),
  m('discriminant', A[6], 'The discriminant', 'discriminant number of solutions real roots',
    'Tells you how many real solutions a quadratic has before you solve it.',
    'D = b² − 4ac  ·  D > 0: two  ·  D = 0: one  ·  D < 0: no real solutions',
    ['Identify a, b and c.', 'Work out b² − 4ac.', 'Read the number of real solutions from its sign.'],
    ex('x² + 4x + 5 = 0', [['D', '16 − 20 = −4'], ['D < 0', 'no real solutions']], 'No real solutions'),
    'If D is a perfect square, the quadratic factors nicely.'),
  m('completing-square', A[6], 'Completing the square', 'completing the square vertex form',
    'Rewrite x² + bx as a perfect square to solve an equation or find the vertex.',
    'x² + bx = (x + b/2)² − (b/2)²',
    ['Make the x² coefficient 1 and move the constant to the other side.', 'Add (b/2)² to both sides.', 'Write the left side as (x + b/2)².', 'Take the square root of both sides (±) and solve.'],
    ex('x² + 6x − 7 = 0', [['Move the 7', 'x² + 6x = 7'], ['Add 9 to both sides', '(x + 3)² = 16'], ['Square root', 'x + 3 = ±4'], ['Solve', 'x = 1 or x = −7']], 'x = 1 or x = −7')),
  m('polynomial-roots', A[6], 'Rational root theorem', 'rational root theorem polynomial cubic roots synthetic division',
    'Lists every possible rational root of a polynomial with integer coefficients.',
    'possible roots = ± (factors of the constant) ÷ (factors of the leading coefficient)',
    ['List the factors p of the constant term and q of the leading coefficient.', 'Test each ± p/q by substituting it (or with synthetic division).', 'When one works, divide it out and solve the smaller polynomial.'],
    ex('x³ − 6x² + 11x − 6 = 0', [['Try ±1, ±2, ±3, ±6', 'x = 1 works'], ['Divide by (x − 1)', 'x² − 5x + 6 = 0'], ['Factor', 'x = 2 or x = 3']], 'x = 1, 2 or 3')),
  m('pythagorean', A[7], 'Pythagorean theorem', 'pythagorean theorem right triangle hypotenuse legs',
    'In a right triangle, the squares of the two legs add up to the square of the hypotenuse.',
    'a² + b² = c²',
    ['Identify the hypotenuse c: the side opposite the right angle (the longest side).', 'Substitute the sides you know.', 'Solve for the missing side and take the square root.'],
    ex('Legs 6 and 8', [['6² + 8² = c²', '36 + 64 = 100'], ['c = √100', '10']], 'c = 10'),
    'Missing a leg instead? Subtract: a² = c² − b².'),
  m('distance-midpoint', A[7], 'Distance and midpoint formulas', 'distance formula midpoint coordinate plane',
    'The Pythagorean theorem on a coordinate grid, and the average of two endpoints.',
    'd = √((x₂ − x₁)² + (y₂ − y₁)²)  ·  M = ((x₁ + x₂)/2, (y₁ + y₂)/2)',
    ['Subtract the x-values and the y-values.', 'For the distance: square both differences, add them and take the square root.', 'For the midpoint: average the x-values and average the y-values.'],
    ex('(1, 2) and (7, 10)', [['Distance', '√(6² + 8²) = 10'], ['Midpoint', '(4, 6)']], 'd = 10, M = (4, 6)')),
  m('area', A[7], 'Area formulas', 'area rectangle triangle parallelogram trapezoid square',
    'How much flat space a shape covers, in square units.',
    'rectangle: lw  ·  triangle: ½bh  ·  parallelogram: bh  ·  trapezoid: ½(b₁ + b₂)h',
    ['Pick the formula for the shape (split unusual shapes into simple ones).', 'Use the height that is perpendicular to the base.', 'Substitute and give the answer in square units.'],
    ex('Trapezoid with bases 6 and 10 and height 4', [['½(6 + 10)(4)', '½ × 16 × 4 = 32']], '32 square units')),
  m('circles', A[7], 'Circles: circumference and area', 'circle circumference area radius diameter pi',
    'Both use π ≈ 3.14. The radius is half the diameter.',
    'C = 2πr = πd  ·  A = πr²',
    ['Find the radius (halve the diameter if that is what you are given).', 'Circumference: multiply 2 × π × r.', 'Area: square the radius, then multiply by π.'],
    ex('Circle with diameter 10', [['Radius', 'r = 5'], ['C = 2π(5)', '≈ 31.4'], ['A = π(5²)', '≈ 78.5']], 'C ≈ 31.4, A ≈ 78.5'),
    'Square the radius before you multiply by π.'),
  m('volume', A[7], 'Volume formulas', 'volume prism cylinder cone sphere cube',
    'How much space a solid takes up, in cubic units.',
    'prism or cylinder: V = Bh  ·  cylinder: πr²h  ·  cone: ⅓πr²h  ·  sphere: ⁴⁄₃πr³',
    ['Identify the solid and find the area of its base B.', 'Multiply by the height (and by ⅓ for cones and pyramids).', 'Give the answer in cubic units.'],
    ex('Cylinder with r = 3 and h = 5', [['π(3²)(5)', '45π ≈ 141.3']], '≈ 141.3 cubic units')),
  m('angles', A[7], 'Angle relationships', 'angles complementary supplementary vertical triangle sum straight line transversal parallel polygon',
    'Facts about angles that let you find a missing one.',
    'triangle: 180°  ·  straight line: 180°  ·  complementary: 90°  ·  vertical angles are equal  ·  polygon: (n − 2) × 180°',
    ['Find the relationship that connects the angles.', 'Write an equation: the angles add up to the total, or they are equal.', 'Solve for the unknown.'],
    ex('Supplementary angles (3x + 15)° and 75°', [['They add to 180°', '3x + 15 + 75 = 180'], ['Solve', '3x = 90, so x = 30']], 'x = 30'),
    'When parallel lines are cut by a transversal, alternate interior angles are equal.'),
  m('similar-figures', A[7], 'Similar figures and scale factor', 'similar triangles scale factor corresponding sides proportional dilation',
    'Similar figures have equal angles and proportional sides.',
    'scale factor k = new side ÷ original side',
    ['Match up the corresponding sides.', 'Find the scale factor from one known pair.', 'Multiply (or set up a proportion) to find the missing side.'],
    ex('Sides 4 and 6 correspond to 10 and x', [['k = 10 ÷ 4', '2.5'], ['x = 6 × 2.5', '15']], 'x = 15'),
    'Areas scale by k² and volumes by k³.'),
  m('sohcahtoa', A[8], 'SOH CAH TOA', 'trigonometry sohcahtoa sine cosine tangent right triangle ratio trig',
    'Ratios of the sides of a right triangle, for an angle θ.',
    'sin θ = opposite/hypotenuse  ·  cos θ = adjacent/hypotenuse  ·  tan θ = opposite/adjacent',
    ['Label the sides from the angle: opposite, adjacent, hypotenuse.', 'Choose the ratio that uses the two sides you know or need.', 'Solve the equation. Use inverse sin, cos or tan to find an angle.'],
    ex('Angle 30°, hypotenuse 10, find the opposite side', [['sin 30° = x ÷ 10', ''], ['x = 10 × 0.5', '5']], '5'),
    'Make sure your calculator is in degree mode for problems in degrees.'),
  m('special-angles', A[8], 'Special angle values', 'special angles unit circle 30 45 60 exact values sin cos tan',
    'Exact trig values worth knowing by heart.',
    'sin 30° = ½  ·  sin 45° = √2/2  ·  sin 60° = √3/2  ·  cos uses the reverse order  ·  tan = sin ÷ cos',
    ['Recall the value from the 30-60-90 or 45-45-90 triangle.', 'Use the sign for the quadrant if the angle is beyond 90°.', 'Combine the values with the order of operations.'],
    ex('sin 30° + cos 60°', [['½ + ½', '1']], '1')),
  m('law-sines-cosines', A[8], 'Law of sines and law of cosines', 'law of sines law of cosines non right triangle oblique',
    'Find sides and angles in triangles that have no right angle.',
    'a/sin A = b/sin B = c/sin C  ·  c² = a² + b² − 2ab·cos C',
    ['Use the law of sines when you know an angle and the side opposite it.', 'Use the law of cosines when you know two sides and the angle between them, or all three sides.', 'Solve, then check that the angles add up to 180°.'],
    ex('a = 5, b = 7, C = 60°', [['c² = 25 + 49 − 70 cos 60°', '74 − 35 = 39'], ['c = √39', '≈ 6.24']], 'c ≈ 6.24')),
  m('statistics', A[9], 'Mean, median, mode and range', 'mean median mode range average data set statistics',
    'Four ways to summarize a list of numbers.',
    'mean = sum ÷ count  ·  median = middle value  ·  mode = most common  ·  range = largest − smallest',
    ['Put the data in order.', 'Mean: add all the values and divide by how many there are.', 'Median: the middle value (average the two middle values when the count is even).', 'Mode: the value that appears most often. Range: largest minus smallest.'],
    ex('3, 7, 7, 9, 14', [['Mean', '40 ÷ 5 = 8'], ['Median', '7'], ['Mode', '7'], ['Range', '14 − 3 = 11']], 'mean 8, median 7, mode 7, range 11')),
  m('probability', A[9], 'Probability', 'probability chance odds favorable outcomes independent events',
    'How likely an event is, from 0 (impossible) to 1 (certain).',
    'P(A) = favorable outcomes ÷ total outcomes  ·  independent: P(A and B) = P(A) × P(B)',
    ['Count the outcomes you want and all the possible outcomes.', 'Divide and simplify.', 'For two independent events in a row, multiply their probabilities.'],
    ex('A bag has 3 red and 5 blue marbles. P(red)?', [['Favorable', '3'], ['Total', '3 + 5 = 8']], '3/8'),
    'Without replacement, the total goes down by one for the second pick.'),
  m('counting', A[9], 'Counting principle, permutations and combinations', 'counting principle combinations permutations outcomes arrangements',
    'Multiply the number of choices at each step.',
    'total = n₁ × n₂ × …  ·  nPr = n! ÷ (n − r)!  ·  nCr = n! ÷ (r!(n − r)!)',
    ['Break the choice into steps.', 'Multiply the number of options at each step.', 'Use permutations when order matters and combinations when it does not.'],
    ex('3 shirts and 4 pairs of pants', [['3 × 4', '12']], '12 outfits')),
  m('power-rule', A[10], 'Power rule for derivatives', 'derivative power rule differentiate calculus tangent line',
    'The derivative of xⁿ is n·xⁿ⁻¹. It gives the slope of the curve at each point.',
    'd/dx (a·xⁿ) = a·n·xⁿ⁻¹  ·  d/dx (c) = 0',
    ['Take each term separately.', 'Multiply the coefficient by the exponent.', 'Lower the exponent by 1.', 'Constants disappear.'],
    ex('d/dx (4x³ − 5x + 2)', [['4 × 3x²', '12x²'], ['−5x¹ becomes −5, the 2 disappears', '12x² − 5']], '12x² − 5')),
];
const BY_ID = Object.fromEntries(METHODS.map(x => [x.id, x]));

const STOP = new Set('how do does i to the a an of is what find solve use using when and for in on with my you can work why get are it this that about explain help me please show calculate whats'.split(' '));
export function searchMethods(q) {
  const words = q.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !STOP.has(w));
  if (!words.length) return [];
  const scored = METHODS.map(x => {
    const name = x.name.toLowerCase(), hay = (x.keys + ' ' + x.area).toLowerCase().split(/\s+/);
    let s = 0;
    for (const w of words) {
      if (name.split(/[^a-z0-9]+/).includes(w)) s += 3;
      else if (hay.includes(w)) s += 2;
      else if (hay.some(h => h.startsWith(w) && w.length > 3) || name.includes(w)) s += 1;
    }
    return [s, x];
  }).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
  if (!scored.length) return [];
  const top = scored[0][0];
  return scored.filter(([s]) => s >= Math.max(2, top * 0.6)).slice(0, 4).map(([, x]) => x);
}

/* ------------------------------------------------------------------ practice questions (original, Common Core aligned) */
const ITEMS = ['notebooks', 'apples', 'movie tickets', 'pens', 'bottles of water', 'sandwiches', 'bus passes'];
const NAMES = ['Maya', 'Jordan', 'Luis', 'Aisha', 'Ethan', 'Priya', 'Marcus', 'Sofia'];
const THINGS = ['jacket', 'pair of sneakers', 'backpack', 'video game', 'bike helmet', 'lamp'];
const g = (id, topic, std, method, make) => ({ id, topic, std, method, make });

const GENS = {
  divFrac: g('divFrac', 'Dividing fractions', '6.NS.A.1', 'dividing-fractions', () => {
    let a, b, c, d; do { b = R(2, 9); a = R(1, b - 1); d = R(2, 9); c = R(1, d - 1); } while (gcd(a, b) !== 1 || gcd(c, d) !== 1);
    const n = a * d, k = b * c, sh = frac(n, k);
    return { prompt: `${a}/${b} ÷ ${c}/${d}`, note: 'Answer as a fraction in simplest form (or a decimal).', kind: 'num', ans: n / k, show: sh,
      steps: [['Keep the first fraction, change ÷ to ×, flip the second', `${a}/${b} × ${d}/${c}`], ['Multiply the numerators and the denominators', `${n}/${k}`], ...(sh !== `${n}/${k}` ? [['Simplify', sh]] : [])],
      wrong: [frac(a * c, b * d), frac(b * c, a * d), frac(a * d + b * c, b * d)] };
  }),
  percentOf: g('percentOf', 'Percent of a number', '6.RP.A.3c', 'percent-of', () => {
    const p = pick([5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 80]), n = R(2, 30) * 10, ans = p * n / 100;
    return { prompt: `What is ${p}% of ${n}?`, kind: 'num', ans, show: dec(ans),
      steps: [['Write the percent as a decimal', `${p}% = ${p / 100}`], ['Multiply', `${p / 100} × ${n} = ${dec(ans)}`]],
      wrong: [dec(ans * 10), dec(n - ans), dec(n / p * 10)] };
  }),
  evalExpr: g('evalExpr', 'Evaluating expressions', '6.EE.A.2c', 'evaluate-expression', () => {
    const a = R(2, 9), b = R(1, 15), v = R(2, 9), sq = Math.random() < .5;
    const ans = sq ? a * v * v + b : a * v + b, ex = sq ? `${a}x² + ${b}` : `${a}x + ${b}`;
    return { prompt: `Evaluate ${ex} when x = ${v}.`, kind: 'num', ans, show: n_(ans),
      steps: sq ? [['Substitute', `${a}(${v})² + ${b}`], ['Exponent first', `${a}(${v * v}) + ${b}`], ['Multiply, then add', `${a * v * v} + ${b} = ${ans}`]]
        : [['Substitute', `${a}(${v}) + ${b}`], ['Multiply, then add', `${a * v} + ${b} = ${ans}`]],
      wrong: sq ? [n_((a * v) ** 2 + b), n_(a * v * 2 + b), n_(a * v + b)] : [n_(a + v + b), n_(a * (v + b)), n_(a * v - b)] };
  }),
  gcf: g('gcf', 'Greatest common factor', '6.NS.B.4', 'euclid', () => {
    let p, q; do { p = R(2, 9); q = R(2, 9); } while (p === q || gcd(p, q) !== 1);
    const k = R(2, 12), A1 = k * p, B1 = k * q, l = A1 * B1 / k;
    return { prompt: `What is the greatest common factor of ${A1} and ${B1}?`, kind: 'num', ans: k, show: n_(k),
      steps: [[`Factors of ${A1}`, factorsOf(A1).join(', ')], [`Factors of ${B1}`, factorsOf(B1).join(', ')], ['The largest factor in both lists', String(k)]],
      wrong: [n_(l), n_(Math.min(A1, B1)), n_(k * 2)] };
  }),
  unitRate: g('unitRate', 'Unit rate', '6.RP.A.2', 'unit-rate', () => {
    const n = R(3, 12), unit = R(4, 40) * .25, total = n * unit, item = pick(ITEMS);
    return { prompt: `${n} ${item} cost ${money(total)}. At the same price, how much does one cost?`, kind: 'num', ans: unit, show: money(unit), tol: .005, fmt: money,
      steps: [['Divide the total by the number of items', `${money(total)} ÷ ${n} = ${money(unit)}`]],
      wrong: [money(unit * 2), money(total / (n + 1)), money(unit + .25)] };
  }),
  mean: g('mean', 'Mean of a data set', '6.SP.B.5c', 'statistics', () => {
    const a = Array.from({ length: 5 }, () => R(2, 20)); let s = a.reduce((x, y) => x + y, 0);
    a[4] -= s % 5; if (a[4] < 1) a[4] += 5; s = a.reduce((x, y) => x + y, 0);
    const med = a.slice().sort((x, y) => x - y)[2];
    return { prompt: `Find the mean of these numbers: ${a.join(', ')}.`, kind: 'num', ans: s / 5, show: n_(s / 5),
      steps: [['Add the values', `${a.join(' + ')} = ${s}`], ['Divide by how many there are', `${s} ÷ 5 = ${s / 5}`]],
      wrong: [n_(med === s / 5 ? med + 1 : med), n_(s), n_(s / 5 + 2)] };
  }),
  integers: g('integers', 'Integer operations', '7.NS.A.1', 'integer-rules', () => {
    if (Math.random() < .5) {
      const a = R(2, 15), b = R(2, 15), c = R(2, 15), ans = -a + b + c;
      return { prompt: `Evaluate: −${a} + ${b} − (−${c})`, kind: 'num', ans, show: n_(ans),
        steps: [['Subtracting a negative is the same as adding', `−${a} + ${b} + ${c}`], ['Add from left to right', `${n_(-a + b)} + ${c} = ${n_(ans)}`]],
        wrong: [n_(-a + b - c), n_(a + b + c), n_(-a - b + c)] };
    }
    const a = R(2, 9), b = R(2, 9), c = R(2, 20), ans = a * b - c;
    return { prompt: `Evaluate: (−${a}) × (−${b}) − ${c}`, kind: 'num', ans, show: n_(ans),
      steps: [['Negative × negative is positive', `(−${a}) × (−${b}) = ${a * b}`], ['Subtract', `${a * b} − ${c} = ${n_(ans)}`]],
      wrong: [n_(-a * b - c), n_(-a * b + c), n_(a * b + c)] };
  }),
  twoStep: g('twoStep', 'Two-step equations', '7.EE.B.4a', 'two-step', (E) => {
    const x = nz(-9, 12), a = pick([-6, -5, -4, -3, -2, 2, 3, 4, 5, 6, 7, 8]), b = nz(-15, 15), c = a * x + b;
    const eq = `${term(a)}${pm(b)} = ${n_(c)}`;
    return { prompt: `Solve for x: ${eq}`, kind: 'num', ans: x, show: 'x = ' + n_(x), eq,
      steps: engineSteps(E, eq), wrong: ['x = ' + dec((c + b) / a), 'x = ' + n_(-x), 'x = ' + n_(c - b)] };
  }),
  discount: g('discount', 'Discounts and percents', '7.RP.A.3', 'discount', () => {
    const P = R(20, 150), d = pick([10, 15, 20, 25, 30, 40]), off = r2(P * d / 100), sale = r2(P - off), t = pick(THINGS);
    return { prompt: `A ${t} costs ${money(P)}. It is on sale for ${d}% off. What is the sale price?`, kind: 'num', ans: sale, show: money(sale), tol: .006, fmt: money,
      steps: [['Find the discount', `${d}% of ${money(P)} = ${money(off)}`], ['Subtract it from the price', `${money(P)} − ${money(off)} = ${money(sale)}`]],
      wrong: [money(off), money(r2(P + off)), money(P - d)] };
  }),
  circle: g('circle', 'Circles', '7.G.B.4', 'circles', () => {
    const r = R(2, 12), useD = Math.random() < .5, area = Math.random() < .5;
    const ans = area ? r2(3.14 * r * r) : r2(2 * 3.14 * r);
    const given = useD ? `a diameter of ${2 * r}` : `a radius of ${r}`;
    return { prompt: `A circle has ${given} centimeters. What is its ${area ? 'area' : 'circumference'}?`, note: 'Use 3.14 for π. Round to the nearest hundredth.', kind: 'num', ans, show: dec(ans) + (area ? ' cm²' : ' cm'), tol: .011,
      steps: [...(useD ? [['Halve the diameter', `r = ${2 * r} ÷ 2 = ${r}`]] : []), area ? ['A = πr²', `3.14 × ${r}² = 3.14 × ${r * r} = ${dec(ans)}`] : ['C = 2πr', `2 × 3.14 × ${r} = ${dec(ans)}`]],
      wrong: area ? [dec(r2(2 * 3.14 * r)) + ' cm²', dec(r2(3.14 * 4 * r * r)) + ' cm²', dec(r2(3.14 * r)) + ' cm²'] : [dec(r2(3.14 * r * r)) + ' cm', dec(r2(3.14 * r)) + ' cm', dec(r2(4 * 3.14 * r)) + ' cm'] };
  }),
  probability: g('probability', 'Simple probability', '7.SP.C.5', 'probability', () => {
    const c = { red: R(1, 9), blue: R(1, 9), green: R(1, 9) }, col = pick(Object.keys(c)), tot = c.red + c.blue + c.green, f = c[col];
    return { prompt: `A bag has ${c.red} red, ${c.blue} blue and ${c.green} green marbles. One marble is picked at random. What is the probability that it is ${col}?`, note: 'Answer as a fraction in simplest form.', kind: 'num', ans: f / tot, show: frac(f, tot),
      steps: [['Favorable outcomes', `${f} ${col}`], ['Total outcomes', `${c.red} + ${c.blue} + ${c.green} = ${tot}`], ['Probability', `${f}/${tot}${frac(f, tot) !== f + '/' + tot ? ' = ' + frac(f, tot) : ''}`]],
      wrong: [frac(f, tot - f), frac(1, 3), frac(f + 1, tot)] };
  }),
  angles: g('angles', 'Angle relationships', '7.G.B.5', 'angles', (E) => {
    const comp = Math.random() < .4, tot = comp ? 90 : 180; let a, b, x, k;
    do { a = R(2, 5); b = R(0, 20); x = R(5, comp ? 15 : 30); k = tot - (a * x + b); } while (k < 10);
    const expr = `${a}x${b ? ' + ' + b : ''}`, eq = `${expr} + ${k} = ${tot}`;
    return { prompt: `Two angles are ${comp ? 'complementary' : 'supplementary'}. One measures (${expr})° and the other measures ${k}°. What is the value of x?`, kind: 'num', ans: x, show: n_(x), eq,
      steps: [[`${comp ? 'Complementary' : 'Supplementary'} angles add up to ${tot}°`, eq], ...engineSteps(E, eq)],
      wrong: [dec((tot - k) / a + (b ? 1 : 0) * 2), n_(a * x + b), dec((tot + k - b) / a)] };
  }),
  exponents: g('exponents', 'Exponent rules', '8.EE.A.1', 'exponent-rules', () => {
    const B = R(2, 7), a = R(2, 9), b = R(2, 9), c = R(1, a + b - 1), n = a + b - c;
    return { prompt: `${B}${sup(a)} × ${B}${sup(b)} ÷ ${B}${sup(c)} = ${B}ⁿ. What is n?`, kind: 'num', ans: n, show: n_(n),
      steps: [['Multiplying: add the exponents', `${B}${sup(a)} × ${B}${sup(b)} = ${B}${sup(a + b)}`], ['Dividing: subtract the exponents', `${B}${sup(a + b)} ÷ ${B}${sup(c)} = ${B}${sup(n)}`]],
      wrong: [n_(a * b - c), n_(a + b + c), n_(a * b)] };
  }),
  pythag: g('pythag', 'Pythagorean theorem', '8.G.B.7', 'pythagorean', () => {
    const [p, q, h] = pick([[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25], [20, 21, 29]]), k = h > 20 ? 1 : pick([1, 1, 2, 3]);
    const A1 = p * k, B1 = q * k, C1 = h * k;
    if (Math.random() < .5) return { prompt: `A right triangle has legs of ${A1} m and ${B1} m. How long is the hypotenuse?`, kind: 'num', ans: C1, show: C1 + ' m',
      steps: [['a² + b² = c²', `${A1}² + ${B1}² = ${A1 * A1} + ${B1 * B1} = ${C1 * C1}`], ['Take the square root', `c = √${C1 * C1} = ${C1}`]],
      wrong: [(A1 + B1) + ' m', (C1 + 2) + ' m', dec(Math.sqrt(B1 * B1 - A1 * A1)) + ' m'] };
    return { prompt: `A right triangle has a hypotenuse of ${C1} m and one leg of ${A1} m. How long is the other leg?`, kind: 'num', ans: B1, show: B1 + ' m',
      steps: [['b² = c² − a²', `${C1}² − ${A1}² = ${C1 * C1} − ${A1 * A1} = ${B1 * B1}`], ['Take the square root', `b = √${B1 * B1} = ${B1}`]],
      wrong: [(C1 - A1) + ' m', dec(Math.sqrt(C1 * C1 + A1 * A1)) + ' m', (B1 + 1) + ' m'] };
  }),
  slope: g('slope', 'Slope', '8.F.B.4', 'slope', () => {
    const x1 = R(-6, 6), y1 = R(-6, 6), dx = nz(-5, 5), dy = nz(-8, 8), x2 = x1 + dx, y2 = y1 + dy;
    return { prompt: `What is the slope of the line through (${n_(x1)}, ${n_(y1)}) and (${n_(x2)}, ${n_(y2)})?`, note: 'Answer as an integer or a fraction in simplest form.', kind: 'num', ans: dy / dx, show: frac(dy, dx),
      steps: [['Rise: subtract the y-values', `${n_(y2)} − ${y1 < 0 ? '(' + n_(y1) + ')' : y1} = ${n_(dy)}`], ['Run: subtract the x-values in the same order', `${n_(x2)} − ${x1 < 0 ? '(' + n_(x1) + ')' : x1} = ${n_(dx)}`], ['Rise ÷ run', `${n_(dy)} ÷ ${n_(dx)} = ${frac(dy, dx)}`]],
      wrong: [frac(dx, dy), frac(-dy, dx), frac(dy + 1, dx)] };
  }),
  system: g('system', 'Systems of equations', '8.EE.C.8b', 'systems', () => {
    const x = R(-5, 9), y = R(-5, 9), a = pick([1, 1, 2, 3]), s = a * x + y, d = x - y;
    return { prompt: `Solve the system:  ${term(a)} + y = ${n_(s)}  and  x − y = ${n_(d)}. What is the value of x?`, kind: 'num', ans: x, show: 'x = ' + n_(x),
      steps: [['Add the equations so y cancels', `${term(a + 1)} = ${n_(s + d)}`], [`Divide by ${a + 1}`, `x = ${n_(x)}`], ['Substitute to find y', `${n_(x)} − y = ${n_(d)}, so y = ${n_(y)}`]],
      wrong: ['x = ' + n_(y), 'x = ' + n_(s + d), 'x = ' + dec((s - d) / 2)] };
  }),
  roots: g('roots', 'Square and cube roots', '8.EE.A.2', 'simplify-radicals', () => {
    if (Math.random() < .6) { const n = R(2, 15); return { prompt: `What is √${n * n}?`, kind: 'num', ans: n, show: n_(n), steps: [[`${n} × ${n} = ${n * n}`, `√${n * n} = ${n}`]], wrong: [n_(n * n / 2), n_(n + 1), n_(n * 2)] }; }
    const n = R(2, 6); return { prompt: `What is ∛${n ** 3}?`, kind: 'num', ans: n, show: n_(n), steps: [[`${n} × ${n} × ${n} = ${n ** 3}`, `∛${n ** 3} = ${n}`]], wrong: [n_(n ** 3 / 3), n_(n * n), n_(n + 1)] };
  }),
  bothSides: g('bothSides', 'Variables on both sides', '8.EE.C.7b', 'both-sides', (E) => {
    const x = nz(-8, 10), c = R(1, 7), a = R(c + 1, 9), b = nz(-12, 12), d = a * x + b - c * x, eq = `${term(a)}${pm(b)} = ${term(c)}${pm(d)}`;
    return { prompt: `Solve for x: ${eq}`, kind: 'num', ans: x, show: 'x = ' + n_(x), eq, steps: engineSteps(E, eq),
      wrong: ['x = ' + n_(-x), 'x = ' + dec((d + b) / (a - c)), 'x = ' + dec((d - b) / (a + c))] };
  }),
  cylinder: g('cylinder', 'Volume of a cylinder', '8.G.C.9', 'volume', () => {
    const r = R(2, 8), h = R(2, 12), V = r2(3.14 * r * r * h);
    return { prompt: `A cylinder has a radius of ${r} in and a height of ${h} in. What is its volume?`, note: 'Use 3.14 for π. Round to the nearest hundredth.', kind: 'num', ans: V, show: dec(V) + ' in³', tol: .011,
      steps: [['V = πr²h', `3.14 × ${r}² × ${h}`], ['Multiply', `3.14 × ${r * r} × ${h} = ${dec(V)}`]],
      wrong: [dec(r2(3.14 * r * h)) + ' in³', dec(r2(2 * 3.14 * r * h)) + ' in³', dec(r2(3.14 * r * r * h / 3)) + ' in³'] };
  }),
  quadratic: g('quadratic', 'Solving quadratics', 'A-REI.B.4b', 'factoring-quadratics', () => {
    let r1, r2_; do { r1 = R(-9, 9); r2_ = R(-9, 9); } while (r1 === r2_ || (!r1 && !r2_));
    const b = -(r1 + r2_), c = r1 * r2_, eq = `x²${pm(b, 'x')}${pm(c)} = 0`, [lo, hi] = [Math.min(r1, r2_), Math.max(r1, r2_)];
    const f = r => (r === 0 ? 'x' : `(x ${r > 0 ? '−' : '+'} ${Math.abs(r)})`), sh = (p, q) => `x = ${n_(Math.min(p, q))} or x = ${n_(Math.max(p, q))}`;
    return { prompt: `Solve: ${eq}`, note: 'Enter both solutions separated by a comma.', kind: 'roots', ans: [lo, hi], show: sh(lo, hi),
      steps: [['Find two numbers that multiply to ' + n_(c) + ' and add to ' + n_(b), `${n_(-r1)} and ${n_(-r2_)}`], ['Factor', `${f(r1)}${f(r2_)} = 0`], ['Set each factor equal to 0', sh(lo, hi)]],
      wrong: (() => {
        const seen = new Set([lo + ',' + hi]), out = [];
        for (const [p, q] of [[-lo, -hi], [lo, -hi], [-lo, hi], [b, c], [lo - 1, hi + 1], [lo + 1, hi], [lo, hi - 1], [lo - 2, hi], [lo, hi + 2]]) {
          const k = Math.min(p, q) + ',' + Math.max(p, q);
          if (p !== q && !seen.has(k)) { seen.add(k); out.push(sh(p, q)); }
          if (out.length === 3) break;
        }
        return out;
      })() };
  }),
  factor: g('factor', 'Factoring quadratics', 'A-SSE.A.2', 'factoring-quadratics', () => {
    let r1, r2_; do { r1 = R(-9, 9); r2_ = R(-9, 9); } while (r1 === r2_ || !r1 || !r2_);
    const b = -(r1 + r2_), c = r1 * r2_, f = r => `(x ${r > 0 ? '−' : '+'} ${Math.abs(r)})`;
    return { prompt: `Factor completely: x²${pm(b, 'x')}${pm(c)}`, note: 'Example format: (x + 2)(x − 5)', kind: 'expr', target: `x^2 + (${b})x + (${c})`, show: f(r1) + f(r2_),
      steps: [['Find two numbers that multiply to ' + n_(c) + ' and add to ' + n_(b), `${n_(-r1)} and ${n_(-r2_)}`], ['Write the factors', f(r1) + f(r2_)]],
      wrong: [f(-r1) + f(-r2_), f(r1) + f(-r2_), `(x${pm(b)})(x${pm(c)})`, f(r1 + (r1 > 0 ? 1 : -1)) + f(r2_)] };
  }),
  fEval: g('fEval', 'Function notation', 'F-IF.A.2', 'functions', () => {
    const a = nz(-4, 4), b = nz(-9, 9), c = R(-9, 9), v = nz(-4, 4), fx = `${term(a, 'x²')}${pm(b, 'x')}${pm(c)}`, ans = a * v * v + b * v + c;
    return { prompt: `f(x) = ${fx}. Find f(${n_(v)}).`, kind: 'num', ans, show: n_(ans),
      steps: [['Substitute', `${n_(a)}(${n_(v)})² ${b < 0 ? '−' : '+'} ${Math.abs(b)}(${n_(v)}) ${c < 0 ? '−' : '+'} ${Math.abs(c)}`], ['Simplify', `${n_(a * v * v)} ${b * v < 0 ? '−' : '+'} ${Math.abs(b * v)} ${c < 0 ? '−' : '+'} ${Math.abs(c)} = ${n_(ans)}`]],
      wrong: [n_(-a * v * v + b * v + c), n_(a * v * v - b * v + c), n_(2 * a * v + b * v + c)] };
  }),
  inequality: g('inequality', 'Linear inequalities', 'A-REI.B.3', 'inequalities', () => {
    const k = R(-8, 8), a = pick([-5, -4, -3, -2, 2, 3, 4, 5]), b = nz(-10, 10), c = a * k + b, op = pick(['<', '>', '≤', '≥']);
    const FL = { '<': '>', '>': '<', '≤': '≥', '≥': '≤' }, fin = a < 0 ? FL[op] : op;
    return { prompt: `Solve: ${term(a)}${pm(b)} ${op} ${n_(c)}`, note: 'Example format: x < 4', kind: 'ineq', ans: { op: fin, v: k }, show: `x ${fin} ${n_(k)}`,
      steps: [[b > 0 ? `Subtract ${b} from both sides` : `Add ${-b} to both sides`, `${term(a)} ${op} ${n_(c - b)}`], [`Divide both sides by ${n_(a)}` + (a < 0 ? ' and flip the sign (dividing by a negative)' : ''), `x ${fin} ${n_(k)}`]],
      wrong: [...new Set([`x ${FL[fin]} ${n_(k)}`, `x ${fin} ${n_(-k)}`, `x ${fin} ${n_(k + 1)}`, `x ${FL[fin]} ${n_(-k)}`, `x ${fin} ${n_(k - 1)}`])].filter(w => w !== `x ${fin} ${n_(k)}`).slice(0, 3) };
  }),
  exponential: g('exponential', 'Compound interest', 'F-LE.A.2', 'compound-growth', () => {
    const P = pick([500, 800, 1000, 1200, 1500, 2000, 2500]), r = pick([2, 3, 4, 5, 6, 8]), t = R(2, 6), A1 = r2(P * (1 + r / 100) ** t);
    return { prompt: `${money(P)} is put in an account that earns ${r}% interest, compounded once a year. How much is in the account after ${t} years?`, note: 'Round to the nearest cent.', kind: 'num', ans: A1, show: money(A1), tol: .011, fmt: money,
      steps: [['Use A = P(1 + r)ᵗ', `A = ${P}(1 + ${r / 100})${sup(t)}`], ['Calculate', `${P} × ${(1 + r / 100).toFixed(2)}${sup(t)} = ${money(A1)}`]],
      wrong: [money(P * (1 + r / 100 * t)), money(P * r / 100 * t), money(r2(P * (1 + r / 100) ** (t + 1)))] };
  }),
  wordLinear: g('wordLinear', 'Writing and solving equations', 'A-CED.A.1', 'two-step', (E) => {
    const j = pick([20, 25, 30, 40, 50, 75]), mo = R(15, 45), n = R(3, 12), T = j + mo * n, who = pick(NAMES), eq = `${j} + ${mo}x = ${T}`;
    return { prompt: `A gym charges a $${j} sign-up fee plus $${mo} per month. ${who} has paid $${T} in total. How many months has ${who} been a member?`, kind: 'num', ans: n, show: n + ' months',
      steps: [['Write an equation (x = months)', eq], ...engineSteps(E, eq)], wrong: [dec(T / mo) + ' months', dec((T + j) / mo) + ' months', (n + 1) + ' months'] };
  }),
  median: g('median', 'Median of a data set', 'S-ID.A.2', 'statistics', () => {
    const k = pick([6, 7]), a = Array.from({ length: k }, () => R(1, 30)), s = a.slice().sort((x, y) => x - y);
    const med = k % 2 ? s[(k - 1) / 2] : (s[k / 2 - 1] + s[k / 2]) / 2, mean = a.reduce((x, y) => x + y, 0) / k;
    return { prompt: `Find the median of: ${a.join(', ')}.`, kind: 'num', ans: med, show: dec(med),
      steps: [['Put the data in order', s.join(', ')], [k % 2 ? 'Take the middle value' : 'Average the two middle values', k % 2 ? String(med) : `(${s[k / 2 - 1]} + ${s[k / 2]}) ÷ 2 = ${dec(med)}`]],
      wrong: [dec(mean), n_(a[Math.floor(k / 2)]), dec(med + 1)] };
  }),
};
export const COURSES = [
  { id: 'g6', name: 'Grade 6', gens: ['divFrac', 'percentOf', 'evalExpr', 'gcf', 'unitRate', 'mean'] },
  { id: 'g7', name: 'Grade 7', gens: ['integers', 'twoStep', 'discount', 'circle', 'probability', 'angles'] },
  { id: 'g8', name: 'Grade 8', gens: ['exponents', 'pythag', 'slope', 'system', 'roots', 'bothSides', 'cylinder'] },
  { id: 'a1', name: 'Algebra 1', gens: ['quadratic', 'factor', 'fEval', 'inequality', 'exponential', 'wordLinear', 'median'] },
];
function engineSteps(E, eq) {
  try { return E.solve(eq, false).steps.filter(s => s.text || s.math).map(s => [s.text || '', s.math || '']); } catch { return []; }
}
function makeQ(genId, E) { const G = GENS[genId], q = G.make(E); return Object.assign(q, { gen: genId, topic: G.topic, std: G.std, method: G.method }); }

/* ------------------------------------------------------------------ answer checking */
function evNum(E, s) {
  const t = String(s).replace(/^\s*[a-z]\s*=\s*/i, '').replace(/[$\s]/g, '').replace(/(\d),(?=\d{3}(\D|$))/g, '$1').replace(/%$/, '')
    .replace(/(cm|in|m|months?|degrees?|°)(²|³)?$/i, '');
  if (!t) return NaN;
  try { return E.evaluate(E.parse(t), 0, false); } catch { return NaN; }
}
const close = (u, a, tol, typed = '') => {
  const d = (String(typed).match(/\.(\d+)/) || ['', ''])[1].length;
  return Math.abs(u - a) <= Math.max(tol ?? 1e-9, d >= 2 && !Number.isInteger(a) ? .5 * 10 ** -d + 1e-12 : 0);
};
const splitList = s => String(s).replace(/[a-z]\s*=/gi, '').split(/,|\bor\b|\band\b|;/i).map(t => t.trim()).filter(Boolean);
function readList(E, s) { return splitList(s).map(t => evNum(E, t)); }
const unsimplified = u => { const f = String(u).trim().match(/^[-−]?\s*(\d+)\s*\/\s*(\d+)$/); return !!f && gcd(+f[1], +f[2]) > 1; };
function matchSets(us, as, tol, typed = []) {
  if (us.length !== as.length || us.some(v => !Number.isFinite(v))) return false;
  const left = as.slice();
  for (const [k, u] of us.entries()) { const i = left.findIndex(a => close(u, a, tol, typed[k])); if (i < 0) return false; left.splice(i, 1); }
  return true;
}
function sameFunction(E, a, b) {
  let f, h; try { f = E.compileFn(a, false); h = E.compileFn(b, false); } catch { return null; }
  return [-2.3, -1, .5, 1.7, 3.1].every(x => { const p = f(x), q = h(x); return Number.isFinite(p) && Number.isFinite(q) && Math.abs(p - q) <= 1e-6 * (1 + Math.abs(p)); });
}
function parseIneq(s) {
  const t = String(s).replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/\s+/g, '');
  let mm = t.match(/^x([<>≤≥])(.+)$/i); if (mm) return { op: mm[1], rhs: mm[2] };
  mm = t.match(/^(.+)([<>≤≥])x$/i); if (mm) return { op: { '<': '>', '>': '<', '≤': '≥', '≥': '≤' }[mm[2]], rhs: mm[1] };
  return null;
}
// Practice questions: returns true, false, or null when the input can't be read.
function checkPractice(E, q, input) {
  const u = input.trim(); if (!u) return null;
  if (q.kind === 'num') { const v = evNum(E, u); if (!Number.isFinite(v)) return null; const ok = close(v, q.ans, q.tol, u); return ok && unsimplified(u) ? 'simplify' : ok; }
  if (q.kind === 'roots') { const vs = readList(E, u); return vs.some(v => !Number.isFinite(v)) ? null : matchSets(vs, q.ans, undefined, splitList(u)); }
  if (q.kind === 'expr') { if (!u.includes('(')) return false; const s = sameFunction(E, u, q.target); return s; }
  if (q.kind === 'ineq') { const p = parseIneq(u); if (!p) return null; const v = evNum(E, p.rhs); return Number.isFinite(v) ? p.op === q.ans.op && close(v, q.ans.v) : null; }
  return null;
}

/* ------------------------------------------------------------------ flashcard decks */
const THEOREMS = [
  ['Pythagorean theorem', 'In a right triangle with legs a and b and hypotenuse c: a² + b² = c²'],
  ['Triangle angle sum theorem', 'The three interior angles of a triangle add up to 180°'],
  ['Exterior angle theorem', 'An exterior angle of a triangle equals the sum of the two interior angles that are not next to it'],
  ['Vertical angles theorem', 'Vertical angles (opposite each other where two lines cross) are equal'],
  ['Polygon angle sum', 'The interior angles of an n-sided polygon add up to (n − 2) × 180°'],
  ['Triangle inequality theorem', 'Any two sides of a triangle add up to more than the third side'],
  ['Alternate interior angles', 'When parallel lines are cut by a transversal, alternate interior angles are equal'],
  ['Corresponding angles', 'When parallel lines are cut by a transversal, corresponding angles are equal'],
  ['AA similarity', 'Two triangles with two pairs of equal angles are similar'],
  ['Zero product property', 'If a × b = 0, then a = 0 or b = 0'],
  ['Fundamental theorem of arithmetic', 'Every whole number greater than 1 is a product of primes in exactly one way'],
  ['Distributive property', 'a(b + c) = ab + ac'],
  ['Commutative properties', 'a + b = b + a  and  a × b = b × a'],
  ['Associative properties', '(a + b) + c = a + (b + c)  and  (ab)c = a(bc)'],
  ['Quadratic formula', 'x = (−b ± √(b² − 4ac)) ÷ 2a'],
  ['Discriminant', 'b² − 4ac: positive → 2 real solutions, zero → 1, negative → none'],
  ['Rational root theorem', 'Possible rational roots = ± factors of the constant ÷ factors of the leading coefficient'],
  ['Law of sines', 'a/sin A = b/sin B = c/sin C'],
  ['Law of cosines', 'c² = a² + b² − 2ab·cos C'],
  ['Pythagorean identity', 'sin²θ + cos²θ = 1'],
  ['Parallel lines', 'Parallel lines have equal slopes'],
  ['Perpendicular lines', 'Perpendicular slopes multiply to −1 (they are negative reciprocals)'],
];
const VOCAB = [
  ['Integer', 'A whole number or its opposite: …, −2, −1, 0, 1, 2, …'], ['Rational number', 'A number that can be written as a fraction of two integers'],
  ['Irrational number', 'A number that can’t be written as a fraction, like √2 or π'], ['Prime number', 'A whole number greater than 1 with exactly two factors: 1 and itself'],
  ['Composite number', 'A whole number greater than 1 with more than two factors'], ['Coefficient', 'The number multiplying a variable, like 5 in 5x'],
  ['Constant', 'A term with no variable, like 7'], ['Variable', 'A letter that stands for an unknown or changing number'],
  ['Expression', 'Numbers, variables and operations with no equals sign, like 3x + 2'], ['Equation', 'A statement that two expressions are equal, like 3x + 2 = 11'],
  ['Inequality', 'A statement that compares two expressions with <, >, ≤ or ≥'], ['Like terms', 'Terms with the same variables raised to the same powers'],
  ['Function', 'A rule that gives exactly one output for each input'], ['Domain', 'All the input values of a function'], ['Range (function)', 'All the output values of a function'],
  ['Slope', 'Steepness of a line: rise ÷ run'], ['y-intercept', 'Where a line crosses the y-axis (the value of y when x = 0)'],
  ['Hypotenuse', 'The longest side of a right triangle, opposite the right angle'], ['Perimeter', 'The distance around a shape'],
  ['Area', 'The amount of flat space inside a shape, in square units'], ['Volume', 'The amount of space inside a solid, in cubic units'],
  ['Mean', 'The sum of the values divided by how many there are'], ['Median', 'The middle value of an ordered data set'], ['Mode', 'The value that appears most often'],
  ['Reciprocal', 'The number you multiply by to get 1: the reciprocal of a/b is b/a'], ['Absolute value', 'The distance of a number from 0, always positive or 0'],
  ['Polynomial', 'A sum of terms like axⁿ with whole-number exponents'], ['Binomial', 'A polynomial with two terms, like x + 3'],
];
const FDP = [[1, 2], [1, 3], [2, 3], [1, 4], [3, 4], [1, 5], [2, 5], [3, 5], [4, 5], [1, 6], [5, 6], [1, 8], [3, 8], [5, 8], [7, 8], [1, 10], [3, 10], [7, 10], [1, 20], [1, 25], [1, 100]];
export const DECKS = [
  { id: 'theorems', name: 'Theorems & properties', desc: 'The rules geometry and algebra are built on.', cards: () => THEOREMS },
  { id: 'formulas', name: 'Formulas', desc: 'Every formula from the Methods library.', cards: () => METHODS.filter(x => x.formula).map(x => [x.name, x.formula]) },
  { id: 'vocab', name: 'Math vocabulary', desc: 'Terms that show up on tests and in word problems.', cards: () => VOCAB },
  { id: 'times', name: 'Multiplication facts', desc: '20 random facts from 2 × 2 to 12 × 12.', cards: () => Array.from({ length: 20 }, () => { const a = R(2, 12), b = R(2, 12); return [`${a} × ${b}`, String(a * b)]; }) },
  { id: 'squares', name: 'Squares & square roots', desc: 'Perfect squares up to 20² and their roots.', cards: () => shuffle(Array.from({ length: 19 }, (_, i) => i + 2)).slice(0, 20).map(n => Math.random() < .5 ? [`${n}²`, String(n * n)] : [`√${n * n}`, String(n)]) },
  { id: 'fdp', name: 'Fractions, decimals, percents', desc: 'Common fractions and their decimal and percent forms.', cards: () => FDP.map(([a, b]) => { const d = a / b; return [`${a}/${b}`, `${+d.toFixed(4)}${String(d).length > 8 ? '…' : ''} = ${+(d * 100).toFixed(2)}%`]; }) },
  { id: 'exps', name: 'Exponent rules', desc: 'Product, quotient, power, zero and negative exponents.', cards: () => [['aᵐ × aⁿ', 'aᵐ⁺ⁿ'], ['aᵐ ÷ aⁿ', 'aᵐ⁻ⁿ'], ['(aᵐ)ⁿ', 'aᵐⁿ'], ['(ab)ⁿ', 'aⁿbⁿ'], ['(a/b)ⁿ', 'aⁿ/bⁿ'], ['a⁰', '1 (when a ≠ 0)'], ['a⁻ⁿ', '1/aⁿ'], ['a^(1/n)', 'ⁿ√a']] },
  { id: 'trig', name: 'Special angles', desc: 'sin, cos and tan of 0°, 30°, 45°, 60° and 90°.', cards: () => [['sin 0°', '0'], ['sin 30°', '1/2'], ['sin 45°', '√2/2'], ['sin 60°', '√3/2'], ['sin 90°', '1'], ['cos 0°', '1'], ['cos 30°', '√3/2'], ['cos 45°', '√2/2'], ['cos 60°', '1/2'], ['cos 90°', '0'], ['tan 30°', '√3/3'], ['tan 45°', '1'], ['tan 60°', '√3'], ['tan 90°', 'undefined']] },
];

/* ------------------------------------------------------------------ styles */
const CSS = `
.nmx-h1{margin:0;font-size:30px;line-height:1.2;font-weight:650;letter-spacing:-.02em}
.nmx-lead{margin:8px 0 24px;color:var(--mu);max-width:600px}
.nmx-mname{margin:14px 0 2px;font-size:22px;font-weight:650;letter-spacing:-.01em}
.nmx-sum{margin:0 0 14px;color:var(--mu)}
.nmx-prob{margin-top:4px;font-size:19px;font-weight:550;word-break:break-word}
.nmx-formula{margin:0 0 14px;padding:12px 14px;border:1px solid var(--ln2);border-radius:9px;background:var(--bg);font:15px/1.55 ui-monospace,"Cascadia Mono",Consolas,monospace;color:#dfe3ea;white-space:pre-wrap;word-break:break-word}
.nmx-how{margin:0;padding-left:22px}
.nmx-how li{padding:3px 0;color:#d2d5db}
.nmx-tip{margin:14px 0 0;padding:10px 12px;border-left:3px solid #f59e0b;background:rgba(245,158,11,.07);border-radius:0 8px 8px 0;font-size:14px;color:#e7d3ae}
.nmx-tip b{color:#fbbf24;font-weight:600}
.nmx-sec{margin-top:22px;padding-top:18px;border-top:1px solid var(--ln)}
.nmx-sec h3{margin:0 0 10px;font-size:13px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--dim)}
.nmx-sec h3 small{margin-left:6px;font-size:12.5px;font-weight:400;letter-spacing:0;text-transform:none}
.nmx-ex{border:1px solid var(--ln);border-radius:10px;overflow:hidden}
.nmx-exq{display:flex;gap:10px;align-items:baseline;padding:10px 14px;background:var(--s2);font-weight:550}
.nmx-exq span{font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--dim)}
.nmx-exl{list-style:none;margin:0;padding:4px 14px;counter-reset:e}
.nmx-exl li{display:grid;grid-template-columns:26px 1fr;padding:7px 0;border-bottom:1px solid var(--ln);counter-increment:e}
.nmx-exl li:last-child{border-bottom:0}
.nmx-exl li::before{content:counter(e);color:var(--dim);font-size:13px}
.nmx-exl .t{grid-column:2;color:var(--mu);font-size:14px}
.nmx-exl .m{grid-column:2;font-size:16px;font-variant-numeric:tabular-nums;word-break:break-word}
.nmx-exa{padding:10px 14px;border-top:1px solid var(--ln);color:var(--mu);font-size:14px}
.nmx-exa b{color:var(--tx);font-weight:600}
.nmx-hints{list-style:none;margin:0 0 10px;padding:0}
.nmx-hints li{padding:9px 12px;margin-bottom:6px;border:1px solid var(--ln);border-radius:9px;background:var(--bg);animation:nmathin .2s ease-out}
.nmx-hints .t{display:block;color:var(--mu);font-size:14px}
.nmx-hints .m{display:block;margin-top:2px;font-size:16px;word-break:break-word}
.nmx-check{display:flex;gap:8px;max-width:440px}
.nmx-in{flex:1;min-width:0;height:42px;padding:0 12px;border:1px solid var(--ln2);border-radius:9px;background:var(--bg);color:var(--tx);font:inherit;font-size:16px;outline:0}
.nmx-in:focus{border-color:var(--ac);box-shadow:0 0 0 3px rgba(59,130,246,.2)}
.nmx-btn{height:42px;padding:0 18px;border-radius:9px;border:1px solid var(--ln2)!important;color:var(--tx);font-weight:550!important;font-size:14.5px;white-space:nowrap}
.nmx-btn:hover{background:var(--s2)}
.nmx-btn.pri{background:var(--tx)!important;border-color:var(--tx)!important;color:#0e0f11!important}
.nmx-btn.pri:hover{opacity:.88}
.nmx-btn:disabled{opacity:.4;cursor:default}
.nmx-fb{min-height:22px;margin-top:8px;font-size:14.5px}
.nmx-fb.ok{color:#6ee7a5}.nmx-fb.bad{color:#fca5a5}.nmx-fb.info{color:var(--mu)}
.nmx-rel{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:20px}
.nmx-rel>span{font-size:13px;color:var(--dim);margin-right:2px}
.nmx-note{margin:18px 0 0;font-size:13px;color:var(--dim)}
.nmx-topic{margin-top:14px;border:1px solid var(--ln);border-radius:12px;background:var(--s1)}
.nmx-topic>summary{display:flex;justify-content:space-between;gap:12px;align-items:baseline;padding:14px 18px;cursor:pointer;list-style:none;font-weight:600;font-size:16.5px}
.nmx-topic>summary::-webkit-details-marker{display:none}
.nmx-topic>summary small{color:var(--dim);font-size:13px;font-weight:400}
.nmx-topic>div{padding:0 18px 18px}
.nmx-topic[open]>summary{border-bottom:1px solid var(--ln);margin-bottom:14px}
.nmx-search{width:100%;height:46px;padding:0 14px;border:1px solid var(--ln2);border-radius:10px;background:var(--s1);color:var(--tx);font:inherit;font-size:16px;outline:0}
.nmx-search:focus{border-color:var(--ac)}
.nmx-chips{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 22px}
.nmx-chip{height:32px;padding:0 12px;border:1px solid var(--ln)!important;border-radius:16px;color:var(--mu);font-size:13.5px}
.nmx-chip:hover{color:var(--tx);border-color:var(--ln2)!important}
.nmx-chip[aria-pressed=true]{background:var(--tx)!important;color:#0e0f11!important;border-color:var(--tx)!important}
.nmx-area{margin:26px 0 6px;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--dim)}
.nmx-row{display:flex;flex-direction:column;align-items:flex-start;width:100%;padding:12px 2px;border-bottom:1px solid var(--ln)!important;text-align:left}
.nmx-row b{font-weight:550;font-size:15.5px}
.nmx-row span{color:var(--mu);font-size:14px}
.nmx-row:hover b{color:var(--ac)}
.nmx-empty{padding:24px 0;color:var(--mu)}
.nmx-back{display:inline-flex;align-items:center;gap:6px;margin-bottom:18px;color:var(--mu);font-size:14px}
.nmx-back:hover{color:var(--tx)}
.nmx-seg{display:inline-flex;padding:3px;border:1px solid var(--ln2);border-radius:10px;background:var(--s1);margin-bottom:14px}
.nmx-seg button{height:34px;padding:0 16px;border-radius:7px;color:var(--mu);font-weight:550;font-size:14px}
.nmx-seg button[aria-selected=true]{background:var(--s2);color:var(--tx);box-shadow:inset 0 0 0 1px var(--ln2)}
.nmx-q{margin-top:6px}
.nmx-tag{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px;color:var(--mu)}
.nmx-tag b{padding:2px 8px;border:1px solid var(--ln2);border-radius:6px;font:600 12px/1.6 ui-monospace,Consolas,monospace;color:#c9ccd3}
.nmx-prompt{margin:14px 0 6px;font-size:21px;font-weight:550;line-height:1.4;word-break:break-word}
.nmx-qnote{margin:0 0 14px;color:var(--dim);font-size:13.5px}
.nmx-qacts{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.nmx-sol{margin-top:4px}
.nmx-stats{display:flex;gap:18px;margin-top:14px;color:var(--dim);font-size:13.5px;font-variant-numeric:tabular-nums}
.nmx-opts{display:grid;gap:8px;margin-top:16px}
.nmx-opt{display:flex;align-items:center;gap:12px;width:100%;min-height:50px;padding:10px 14px!important;border:1px solid var(--ln2)!important;border-radius:10px;text-align:left;font-size:16px}
.nmx-opt:hover{background:var(--s2)}
.nmx-opt i{flex:none;display:grid;place-items:center;width:26px;height:26px;border:1px solid var(--ln2);border-radius:50%;font:600 13px/1 system-ui,sans-serif;font-style:normal;color:var(--mu)}
.nmx-opt[aria-checked=true]{border-color:var(--ac)!important;background:rgba(59,130,246,.1)}
.nmx-opt[aria-checked=true] i{background:var(--ac);border-color:var(--ac);color:#fff}
.nmx-tbar{display:flex;justify-content:space-between;color:var(--mu);font-size:14px;font-variant-numeric:tabular-nums}
.nmx-prog{height:4px;margin:8px 0 14px;border-radius:4px;background:var(--ln);overflow:hidden}
.nmx-prog i{display:block;height:100%;background:var(--ac);transition:width .25s}
.nmx-tnav{display:flex;justify-content:space-between;margin-top:14px}
.nmx-score{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}
.nmx-score b{font-size:44px;font-weight:700;letter-spacing:-.03em}
.nmx-score span{color:var(--mu)}
.nmx-std{list-style:none;margin:16px 0 0;padding:0;border-top:1px solid var(--ln)}
.nmx-std li{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--ln);font-size:14.5px}
.nmx-std code{font:600 12.5px ui-monospace,Consolas,monospace;color:#c9ccd3;margin-right:8px}
.nmx-rev{margin-top:10px;border:1px solid var(--ln);border-radius:10px;padding:12px 14px}
.nmx-rev>div{font-weight:550}
.nmx-rev p{margin:6px 0 0;font-size:14px;color:var(--mu)}
.nmx-rev .y{color:#fca5a5}.nmx-rev .y.ok{color:#6ee7a5}
.nmx-rev details{margin-top:6px}
.nmx-rev summary{cursor:pointer;color:var(--mu);font-size:13.5px}
.nmx-decks{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.nmx-deck{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:16px!important;border:1px solid var(--ln)!important;border-radius:12px;background:var(--s1)!important;text-align:left;transition:border-color .15s}
.nmx-deck:hover{border-color:var(--ln2)!important}
.nmx-deck b{font-size:16px;font-weight:600}
.nmx-deck span{color:var(--mu);font-size:13.5px}
.nmx-deck small{margin-top:6px;color:var(--dim);font-size:12.5px}
.nmx-fc{perspective:1400px;height:280px;margin:6px 0 10px;cursor:pointer;outline:0}
.nmx-fc-in{position:relative;height:100%;transition:transform .45s cubic-bezier(.3,.7,.3,1);transform-style:preserve-3d}
.nmx-fc.flip .nmx-fc-in{transform:rotateY(180deg)}
.nmx-fc-face{position:absolute;inset:0;display:grid;place-items:center;padding:28px;border:1px solid var(--ln2);border-radius:16px;background:var(--s1);backface-visibility:hidden;-webkit-backface-visibility:hidden;text-align:center;font-size:24px;font-weight:550;line-height:1.4;word-break:break-word}
.nmx-fc-face.back{transform:rotateY(180deg);background:#12141a;font-size:19px;font-weight:450}
.nmx-fc:focus-visible .nmx-fc-face{border-color:var(--ac)}
.nmx-fc-face small{position:absolute;top:14px;left:18px;font-size:11.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--dim)}
.nmx-fhint{margin:0;text-align:center;color:var(--dim);font-size:13px}
.nmx-facts{display:flex;justify-content:center;gap:10px;margin-top:14px}
.nmx-facts .nmx-btn{min-width:130px}
.nmx-facts kbd{margin-left:8px;padding:1px 6px;border:1px solid currentColor;border-radius:4px;font:11px ui-monospace,monospace;opacity:.6}
.nmx-sbar{display:flex;justify-content:space-between;align-items:center;gap:10px;color:var(--mu);font-size:14px}
.nmx-sbar b{color:var(--tx);font-weight:600}
@media (max-width:700px){
 .nmx-h1{font-size:25px}
 .nmx-prompt{font-size:18.5px}
 .nmx-fc{height:240px}
 .nmx-fc-face{font-size:21px;padding:22px}
 .nmx-facts .nmx-btn{min-width:0;flex:1}
 .nmx-facts kbd{display:none}
 .nmx-check{max-width:none}
}
`;

/* ------------------------------------------------------------------ UI */
const methodHTML = (x, withExample = true) => `
  ${x.formula ? `<div class="nmx-formula">${esc(x.formula)}</div>` : ''}
  <ol class="nmx-how">${x.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
  ${withExample ? `<div class="nmx-sec"><h3>Example</h3>${exampleHTML(x.ex.q, x.ex.l, x.ex.a)}</div>` : ''}
  ${x.tip ? `<p class="nmx-tip"><b>Watch out:</b> ${esc(x.tip)}</p>` : ''}`;
const exampleHTML = (q, lines, a) => `<div class="nmx-ex"><div class="nmx-exq"><span>Example</span>${esc(q)}</div>
  <ol class="nmx-exl">${lines.map(([t, mth]) => `<li>${t ? `<span class="t">${esc(t)}</span>` : ''}${mth ? `<span class="m">${esc(mth)}</span>` : ''}</li>`).join('')}</ol>
  <div class="nmx-exa">Answer: <b>${esc(a)}</b></div></div>`;

export function createLearn(E, host) {
  if (!document.getElementById('nmx-css')) { const st = document.createElement('style'); st.id = 'nmx-css'; st.textContent = CSS; document.head.append(st); }
  const views = {};

  /* ---------------- Ask: how to solve, without the answer */
  function cleanAsk(s) {
    return s.trim().replace(/^how\s+(do|can|would|should)\s+(i|you|we)\s+|^how\s+to\s+/i, '')
      .replace(/^(solve|find|work out|figure out|calculate|compute|get|do)\b\s*:?\s*/i, '').replace(/[?!.]+$/, '').trim();
  }
  // "a/b ÷ c/d" means fraction ÷ fraction to a student; the engine reads it left to right. Handle × and ÷ of two fractions here.
  function fracOp(q) {
    const mm = q.match(/^\s*(\d+)\s*\/\s*(\d+)\s*([×*÷])\s*(\d+)\s*\/\s*(\d+)\s*$/); if (!mm) return null;
    const [a, b, c, d] = [+mm[1], +mm[2], +mm[4], +mm[5]], div = mm[3] === '÷';
    if (!b || !d || (div && !c)) return null;
    const n = div ? a * d : a * c, k = div ? b * c : b * d, sh = frac(n, k), steps = [];
    if (div) steps.push({ text: 'Keep the first fraction, change ÷ to ×, flip the second', math: `${a}/${b} × ${d}/${c}` });
    steps.push({ text: 'Multiply the numerators and the denominators', math: `${n}/${k}` });
    if (sh !== `${n}/${k}`) steps.push({ text: 'Simplify', math: sh });
    return { title: 'Step by step', answer: sh, steps };
  }
  const solveQ = (q, deg) => fracOp(q) || E.solve(q, deg);
  function classify(q, res) {
    const t = res.title, st = res.steps.map(s => s.text || '').join(' ');
    if (t === 'Solve for x') {
      if (/quadratic formula|Identify a, b and c/.test(st)) return ['quadratic-formula', 'factoring-quadratics', 'discriminant', 'completing-square'];
      if (/numerically|degree/i.test(st)) return ['polynomial-roots', 'zero-product'];
      const [l, r] = q.split('=');
      return /x/.test(l) && /x/.test(r || '') ? ['both-sides', 'two-step', 'distributive'] : ['two-step', 'both-sides', 'distributive'];
    }
    if (t === 'Step by step') {
      if (/sin|cos|tan/.test(q)) return ['special-angles', 'sohcahtoa', 'order-of-operations'];
      const fr = /\d\s*\/\s*\d/.test(q);
      if (fr && /÷/.test(q)) return ['dividing-fractions', 'simplify-fractions'];
      if (fr && /[×*]/.test(q)) return ['multiplying-fractions', 'simplify-fractions'];
      if (fr) return ['adding-fractions', 'lcm', 'simplify-fractions'];
      if (/−|-\s*\(|\(\s*-/.test(q) && /-|−/.test(q.replace(/^\s*-/, ''))) return ['integer-rules', 'order-of-operations'];
      return /\^|²|³/.test(q) ? ['order-of-operations', 'exponent-rules'] : ['order-of-operations', 'integer-rules'];
    }
    const map = { 'Percent change': ['percent-change', 'discount'], 'Prime factorization': ['prime-factorization', 'divisibility'], 'Prime check': ['prime-test', 'divisibility'],
      'Greatest common divisor': ['euclid', 'prime-factorization'], 'Least common multiple': ['lcm', 'euclid'], 'Square root': ['simplify-radicals'], Derivative: ['power-rule'],
      Simplified: ['foil', 'distributive'], Factor: ['factoring-quadratics', 'zero-product'], 'Simplify a fraction': ['simplify-fractions', 'euclid'],
      'Expression in x': ['evaluate-expression', 'distributive'], 'Check an equation': ['order-of-operations'] };
    if (t === 'Percentage') return /what percent/i.test(q) ? ['percent-what', 'fdp'] : /of what/i.test(q) ? ['percent-whole', 'percent-of'] : ['percent-of', 'fdp'];
    return map[t] || ['order-of-operations'];
  }
  function hintsFor(res) {
    let st = res.steps.filter(s => (s.text || s.math) && !/^check/i.test(s.text || ''));
    if (st.length < 2) return [];
    st = st.slice(0, -1);
    const core = res.answer.split('=').pop().trim(), out = [];
    const gives = m => { const t = (m || '').trim(); return !!core && (t === core || t.endsWith('= ' + core) || t.endsWith('=' + core)); };
    for (const s of st) { if (gives(s.math)) break; out.push(s); }
    return out;
  }
  function similar(q, res, deg) {
    if (!/\d/.test(q)) return null;
    const orig = res.answer, nice = a => !/\d\.\d{3,}/.test(a) && (!/√/.test(a) || /√/.test(orig)) && (/no real/i.test(a) === /no real/i.test(orig)) && !/i\b/.test(a) && (!/\d\s*\/\s*\d/.test(a) || /\d\s*\/\s*\d/.test(orig)) && (!/\./.test(a) || /\./.test(orig)) && (!/\d√/.test(orig) || /\d√/.test(a)) && (core(orig) === '1' || core(a) !== '1');
    const core = a => a.split('=').pop().trim();
    const reduced = t => [...t.matchAll(/(\d+)\s*\/\s*(\d+)/g)].every(([, p, q]) => gcd(+p, +q) === 1 && +q > 1);
    const nums = t => (t.match(/\d+/g) || []).join(',');
    for (let i = 0; i < 80; i++) {
      const s = q.replace(/(\^\s*)?(\d+(?:\.\d+)?)/g, (mm, pw, n) => {
        if (pw) return mm; const v = +n; if (!Number.isInteger(v) || v <= 1) return mm;
        return String(v <= 12 ? R(2, 12) : R(Math.max(2, Math.round(v * .5)), Math.round(v * 1.5)));
      });
      if (s === q || (reduced(q) && !reduced(s)) || /\((\d+),\s*\1\)/.test(s)) continue;
      try { const r = solveQ(s, deg); if (r.title === res.title && nice(r.answer) && Math.abs(r.steps.length - res.steps.length) <= 2) return { q: s, res: r }; } catch { /* try again */ }
    }
    return null;
  }
  // The student's own problem: compares their answer with the engine's without ever showing it.
  function checkOwn(q, res, input, deg) {
    const u = input.trim(); if (!u) return null;
    const t = res.title;
    if (t === 'Prime check') {
      const prime = !/not prime/i.test(res.answer), said = /\bnot\b|\bno\b|composite/i.test(u) ? false : /prime|yes/i.test(u) ? true : null;
      return said === null ? null : said === prime;
    }
    if (t === 'Solve for x') {
      if (/no real/i.test(res.answer)) return /no\b.*solution|none|no real|∅/i.test(u);
      const want = [];
      for (const p of res.answer.split(/\bor\b|,/)) {
        const s = p.replace(/^\s*x\s*=\s*/, '').trim(); if (!s) continue;
        if (s.includes('±')) want.push(evNum(E, s.replace('±', '+')), evNum(E, s.replace('±', '-'))); else want.push(evNum(E, s));
      }
      const got = readList(E, u);
      if (got.some(v => !Number.isFinite(v))) return null;
      return matchSets(got, [...new Set(want.map(v => +v.toFixed(9)))], undefined, splitList(u));
    }
    let target = res.answer.split('=').pop().replace(/%/g, '').trim(), mine = u.replace(/%/g, '');
    if (t === 'Percent change') { const neg = /decrease|down|less|drop|fell|lost/i.test(mine); mine = mine.replace(/[a-z\s]+/gi, ''); if (neg && !/^[-−]/.test(mine)) mine = '-' + mine; target = target.replace(/^\+/, ''); }
    if (t === 'Prime factorization') {
      const bases = (u.replace(/\^\s*\d+/g, '').match(/\d+/g) || []).map(Number);
      if (!bases.length || !bases.every(isPrime) || /[+\-−]/.test(u)) return false;
    }
    if (t === 'Simplify a fraction') { const f = u.match(/^\s*(-?\d+)\s*\/\s*(\d+)\s*$/); if (f && gcd(+f[1], +f[2]) !== 1) return false; }
    if (t === 'Square root') { const r = u.match(/(?:√|sqrt\s*\(?)\s*(\d+)/); if (r) { const n = +r[1]; for (let k = 2; k * k <= n; k++) if (n % (k * k) === 0) return false; } }
    if (t === 'Factor' && !u.includes('(')) return false;
    if (t === 'Simplified' && u.includes('(')) return false;
    const a = evNum(E, target);
    if (Number.isFinite(a) && !/x/.test(target)) { const v = evNum(E, mine); if (!Number.isFinite(v)) return null; const ok = close(v, a, undefined, mine); return ok && unsimplified(mine) ? 'simplify' : ok; }
    return sameFunction(E, mine.replace(/^\s*(f′\(x\)|f'\(x\)|y)\s*=\s*/i, ''), target);
  }

  function guide(out, raw) {
    const deg = host.deg(), q = cleanAsk(raw);
    let res = null, err = null;
    if (q) try { res = solveQ(q, deg); } catch (e) { err = e; }
    if (res && res.title === 'Expression in x' && /[a-wyz]{3,}/i.test(q.replace(/sqrt|sin|cos|tan|log|ln|abs|pi/gi, ''))) res = null;
    if (!res) {
      const found = searchMethods(raw);
      if (!found.length) {
        out.innerHTML = `<div class="nmath-err" role="alert"><div>${esc(err && err.message && !/Type a problem/.test(err.message) ? err.message : 'I couldn’t match that to a problem or a topic.')} Try a problem like <b>3x − 4 = 11</b> or a topic like <b>slope</b>, <b>Pythagorean theorem</b> or <b>percent change</b>.</div></div>`;
        return;
      }
      out.innerHTML = `<div class="nmath-k" style="margin-bottom:2px">Methods for “${esc(raw.trim())}”</div>` + found.map((x, i) => `
        <details class="nmx-topic"${i ? '' : ' open'}><summary>${esc(x.name)}<small>${esc(x.area)}</small></summary><div>
          <p class="nmx-sum">${esc(x.sum)}</p>${methodHTML(x)}
          ${practiceFor(x.id) ? `<div class="nmx-rel"><button class="nmath-chip" data-practice="${x.id}">Practice this</button></div>` : ''}
        </div></details>`).join('');
      wireLinks(out);
      return;
    }
    const ids = classify(q, res), x = BY_ID[ids[0]], hints = hintsFor(res), sim = similar(q, res, deg);
    const canCheck = !['Expression in x', 'Check an equation'].includes(res.title);
    const exLines = sim ? sim.res.steps.filter(s => (s.text || s.math) && !/^check/i.test(s.text || '')).map(s => [s.text || '', s.math || '']) : null;
    out.innerHTML = `<div class="nmath-card">
      <div class="nmath-k">How to solve</div>
      <div class="nmx-prob">${esc(E.pretty(q))}</div>
      <h2 class="nmx-mname">${esc(x.name)}</h2>
      <p class="nmx-sum">${esc(x.sum)}</p>
      ${methodHTML(x, false)}
      <div class="nmx-sec"><h3>Worked example<small>${sim ? 'a similar problem with different numbers' : ''}</small></h3>
        ${sim ? exampleHTML(E.pretty(sim.q), exLines, sim.res.answer) : exampleHTML(x.ex.q, x.ex.l, x.ex.a)}</div>
      ${hints.length ? `<div class="nmx-sec"><h3>Hints for your problem</h3><ol class="nmx-hints"></ol>
        <button class="nmath-chip" data-hint>Show hint 1 of ${hints.length}</button></div>` : ''}
      ${canCheck ? `<div class="nmx-sec"><h3>Check your answer</h3>
        <form class="nmx-check" autocomplete="off"><input class="nmx-in" aria-label="Your answer" spellcheck="false" autocapitalize="off" placeholder="${res.title === 'Solve for x' ? 'e.g. 4, or 2, −3 for two answers' : 'Your answer'}"><button class="nmx-btn pri" type="submit">Check</button></form>
        <div class="nmx-fb" aria-live="polite"></div></div>` : ''}
      ${ids.length > 1 ? `<div class="nmx-rel"><span>Related</span>${ids.slice(1).map(id => `<button class="nmath-chip" data-method="${id}">${esc(BY_ID[id].name)}</button>`).join('')}${practiceFor(x.id) ? `<button class="nmath-chip" data-practice="${x.id}">Practice this</button>` : ''}</div>` : ''}
      <p class="nmx-note">Nimbus Math shows the method; working out the answer is up to you.</p>
    </div>`;
    const card = out.firstElementChild;
    let shown = 0;
    const hb = card.querySelector('[data-hint]');
    if (hb) hb.onclick = () => {
      const s = hints[shown++], li = document.createElement('li');
      li.innerHTML = `${s.text ? `<span class="t">${esc(s.text)}</span>` : ''}${s.math ? `<span class="m">${esc(s.math)}</span>` : ''}`;
      card.querySelector('.nmx-hints').append(li);
      if (shown >= hints.length) { hb.textContent = 'That’s every hint. The last step is yours.'; hb.disabled = true; } else hb.textContent = `Show hint ${shown + 1} of ${hints.length}`;
    };
    const form = card.querySelector('.nmx-check');
    if (form) form.onsubmit = e => {
      e.preventDefault();
      const fb = card.querySelector('.nmx-fb'), ok = checkOwn(q, res, form.firstElementChild.value, deg);
      fb.className = 'nmx-fb ' + (ok === null || ok === 'simplify' ? 'info' : ok ? 'ok' : 'bad');
      fb.textContent = ok === 'simplify' ? 'That’s equal to the answer, but simplify it: divide the top and bottom by their greatest common factor.' : ok === null ? 'I couldn’t read that answer. Type a number like 6, −3/4 or 2.5, or two answers like 2, −3.'
        : ok ? 'Correct. Nice work.' : (shown < hints.length ? 'Not quite. Check your steps, or open the next hint.' : 'Not quite. Compare your steps with the worked example.');
    };
    wireLinks(card);
  }
  function wireLinks(root) {
    root.querySelectorAll('[data-method]').forEach(b => { b.onclick = () => openMethod(b.dataset.method); });
    root.querySelectorAll('[data-practice]').forEach(b => { b.onclick = () => openPractice(b.dataset.practice); });
  }
  function practiceFor(methodId) {
    for (const c of COURSES) for (const id of c.gens) if (GENS[id].method === methodId) return { course: c.id, gen: id };
    return null;
  }

  /* ---------------- Methods library */
  function mountLibrary(pane) {
    let area = '', query = '';
    pane.innerHTML = `<h1 class="nmx-h1">Theorems & methods</h1>
      <p class="nmx-lead">${METHODS.length} methods, formulas and theorems from grade 6 through Algebra 2, each with steps, a worked example and the usual mistake to avoid.</p>
      <div class="nmx-libtop"><input class="nmx-search" type="search" placeholder="Search: slope, Pythagorean, percent, factoring…" aria-label="Search methods">
      <div class="nmx-chips" role="group" aria-label="Filter by area"><button class="nmx-chip" aria-pressed="true" data-area="">All</button>${AREAS.map(a => `<button class="nmx-chip" aria-pressed="false" data-area="${esc(a)}">${esc(a)}</button>`).join('')}</div></div>
      <div class="nmx-lib"></div>`;
    const top = pane.querySelector('.nmx-libtop'), list = pane.querySelector('.nmx-lib'), search = pane.querySelector('.nmx-search');
    function renderList() {
      top.hidden = false;
      const hits = query ? searchMethods(query).concat(METHODS.filter(x => (x.name + ' ' + x.keys).toLowerCase().includes(query.toLowerCase()))) : METHODS;
      const shown = [...new Set(hits)].filter(x => !area || x.area === area);
      if (!shown.length) { list.innerHTML = `<p class="nmx-empty">Nothing matches “${esc(query)}”. Try a shorter word.</p>`; return; }
      const groups = AREAS.map(a => [a, shown.filter(x => x.area === a)]).filter(([, l]) => l.length);
      list.innerHTML = groups.map(([a, l]) => `<div class="nmx-area">${esc(a)}</div>` + l.map(x => `<button class="nmx-row" data-id="${x.id}"><b>${esc(x.name)}</b><span>${esc(x.sum)}</span></button>`).join('')).join('');
    }
    function renderDetail(id) {
      const x = BY_ID[id]; if (!x) return;
      top.hidden = true;
      const p = practiceFor(id);
      list.innerHTML = `<button class="nmx-back" data-back>← All methods</button>
        <div class="nmath-card"><div class="nmath-k">${esc(x.area)}</div><h2 class="nmx-mname" style="margin-top:4px">${esc(x.name)}</h2><p class="nmx-sum">${esc(x.sum)}</p>${methodHTML(x)}
        ${p ? `<div class="nmx-rel"><button class="nmath-chip" data-practice="${id}">Practice this</button></div>` : ''}</div>`;
      wireLinks(list);
      scrollTo({ top: 0 });
    }
    search.addEventListener('input', () => { query = search.value.trim(); renderList(); });
    top.querySelector('.nmx-chips').addEventListener('click', e => {
      const b = e.target.closest('[data-area]'); if (!b) return;
      area = b.dataset.area; top.querySelectorAll('[data-area]').forEach(c => c.setAttribute('aria-pressed', String(c === b))); renderList();
    });
    list.addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) renderDetail(r.dataset.id); else if (e.target.closest('[data-back]')) renderList(); });
    renderList();
    views.library = { detail: renderDetail };
  }
  function openMethod(id) { host.setTab('methods'); views.library.detail(id); }

  /* ---------------- Practice and practice tests */
  function mountPractice(pane) {
    const st = { mode: 'practice', course: 'g7', topic: '', q: null, tries: 0, done: false, streak: 0, right: 0, total: 0, timer: 0 };
    pane.innerHTML = `<h1 class="nmx-h1">Practice</h1>
      <p class="nmx-lead">Original questions in the style of district benchmarks and state tests, sorted by grade and Common Core standard. The numbers change every time.</p>
      <div class="nmx-seg" role="tablist"><button role="tab" data-mode="practice" aria-selected="true">Practice</button><button role="tab" data-mode="test" aria-selected="false">Practice test</button></div>
      <div class="nmx-chips nmx-courses" role="group" aria-label="Course">${COURSES.map(c => `<button class="nmx-chip" data-course="${c.id}" aria-pressed="${c.id === st.course}">${c.name}</button>`).join('')}</div>
      <div class="nmx-body"></div>`;
    const body = pane.querySelector('.nmx-body');
    pane.querySelector('.nmx-seg').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (!b) return; st.mode = b.dataset.mode; paintTop(); render(); });
    pane.querySelector('.nmx-courses').addEventListener('click', e => { const b = e.target.closest('[data-course]'); if (!b) return; st.course = b.dataset.course; st.topic = ''; paintTop(); render(); });
    function paintTop() {
      pane.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === st.mode)));
      pane.querySelectorAll('[data-course]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.course === st.course)));
    }
    const course = () => COURSES.find(c => c.id === st.course);
    function render() { clearInterval(st.timer); st.mode === 'practice' ? practice(true) : testIntro(); }

    function practice(fresh) {
      const c = course();
      if (fresh || !st.q) { st.q = makeQ(st.topic || pick(c.gens), E); st.tries = 0; st.done = false; }
      const q = st.q;
      body.innerHTML = `<div class="nmx-chips" role="group" aria-label="Topic" style="margin-top:-8px"><button class="nmx-chip" data-topic="" aria-pressed="${!st.topic}">Mixed</button>${c.gens.map(id => `<button class="nmx-chip" data-topic="${id}" aria-pressed="${st.topic === id}">${esc(GENS[id].topic)}</button>`).join('')}</div>
        <div class="nmath-card nmx-q">
          <div class="nmx-tag"><b>${esc(q.std)}</b>${esc(q.topic)}</div>
          <div class="nmx-prompt">${esc(q.prompt)}</div>
          ${q.note ? `<p class="nmx-qnote">${esc(q.note)}</p>` : ''}
          <form class="nmx-check" autocomplete="off"><input class="nmx-in" aria-label="Your answer" spellcheck="false" autocapitalize="off" placeholder="Your answer"><button class="nmx-btn pri" type="submit">Check</button></form>
          <div class="nmx-fb" aria-live="polite"></div>
          <div class="nmx-qacts"><button class="nmath-chip" data-act="method">How to solve this</button><button class="nmath-chip" data-act="solution">Show solution</button><button class="nmath-chip" data-act="next">${st.done ? 'Next question' : 'Skip'} →</button></div>
          <div class="nmx-sol"></div>
        </div>
        <div class="nmx-stats"><span>Streak ${st.streak}</span><span>${st.right} of ${st.total} correct this session</span></div>`;
      const form = body.querySelector('form'), input = form.firstElementChild, fb = body.querySelector('.nmx-fb'), sol = body.querySelector('.nmx-sol');
      input.focus({ preventScroll: true });
      body.querySelector('[role=group]').addEventListener('click', e => { const b = e.target.closest('[data-topic]'); if (!b) return; st.topic = b.dataset.topic; practice(true); });
      form.onsubmit = e => {
        e.preventDefault();
        if (st.done) return practice(true);
        const ok = checkPractice(E, q, input.value);
        if (ok === 'simplify') { fb.className = 'nmx-fb info'; fb.textContent = 'Right value, but write it in simplest form.'; return; }
        if (ok === null) { fb.className = 'nmx-fb info'; fb.textContent = q.kind === 'expr' ? 'Type the factors, like (x + 2)(x − 5).' : q.kind === 'ineq' ? 'Type an inequality, like x < 4.' : 'I couldn’t read that. Type a number like 12, −3/4 or 2.5.'; return; }
        st.tries++;
        if (ok) {
          if (st.tries === 1) { st.streak++; st.right++; }
          st.total += 1; st.done = true;
          fb.className = 'nmx-fb ok'; fb.textContent = st.tries === 1 ? 'Correct.' : 'Correct, on try ' + st.tries + '.';
          form.lastElementChild.textContent = 'Next question'; body.querySelector('[data-act=next]').textContent = 'Next question →';
          body.querySelector('.nmx-stats').innerHTML = `<span>Streak ${st.streak}</span><span>${st.right} of ${st.total} correct this session</span>`;
          form.lastElementChild.focus();
        } else {
          if (st.tries === 1) st.streak = 0;
          fb.className = 'nmx-fb bad'; fb.textContent = st.tries < 2 ? 'Not quite. Try again, or open “How to solve this”.' : 'Still not it. You can look at the solution.';
          input.select();
        }
      };
      body.querySelector('.nmx-qacts').addEventListener('click', e => {
        const a = e.target.closest('[data-act]'); if (!a) return;
        if (a.dataset.act === 'next') { if (!st.done) { st.total++; st.streak = 0; } return practice(true); }
        if (a.dataset.act === 'method') { const x = BY_ID[q.method]; sol.innerHTML = `<div class="nmx-sec"><h3>${esc(x.name)}</h3>${methodHTML(x, false)}</div>`; }
        if (a.dataset.act === 'solution') {
          if (!st.done) { st.total++; st.streak = 0; st.done = true; body.querySelector('[data-act=next]').textContent = 'Next question →'; form.lastElementChild.textContent = 'Next question'; }
          sol.innerHTML = `<div class="nmx-sec"><h3>Solution</h3>${exampleHTML(q.prompt, q.steps, q.show).replace('<span>Example</span>', '<span>Question</span>')}</div>`;
        }
      });
    }

    function testIntro() {
      const c = course(), best = store('best.' + c.id);
      body.innerHTML = `<div class="nmath-card"><div class="nmath-k">${esc(c.name)} practice test</div>
        <h2 class="nmx-mname">10 multiple-choice questions</h2>
        <p class="nmx-sum">Mixed topics from the ${esc(c.name)} standards: ${c.gens.map(id => esc(GENS[id].topic.toLowerCase())).join(', ')}. You get a score, a breakdown by standard and a full solution for every question at the end.</p>
        ${best != null ? `<p class="nmx-qnote">Your best score: ${best}/10</p>` : ''}
        <button class="nmx-btn pri" data-start>Start test</button></div>`;
      body.querySelector('[data-start]').onclick = startTest;
    }
    function startTest() {
      const c = course(), order = [];
      while (order.length < 10) order.push(...shuffle(c.gens));
      const qs = order.slice(0, 10).map(id => {
        const q = makeQ(id, E), opts = new Set([q.show]);
        for (const w of q.wrong || []) if (w && !/NaN|Infinity/.test(w) && w !== q.show && checkPractice(E, q, w) !== true) opts.add(w);
        let k = 1; while (opts.size < 4 && k < 40) { opts.add(variant(q, k++)); opts.delete(undefined); }
        q.opts = shuffle([...opts].slice(0, 4)); q.pickd = -1; return q;
      });
      const t0 = Date.now(); let i = 0;
      const show = () => {
        const q = qs[i];
        body.innerHTML = `<div class="nmx-tbar"><span>Question ${i + 1} of 10</span><span class="nmx-time"></span></div><div class="nmx-prog"><i style="width:${i * 10}%"></i></div>
          <div class="nmath-card nmx-q"><div class="nmx-tag"><b>${esc(q.std)}</b>${esc(q.topic)}</div><div class="nmx-prompt">${esc(q.prompt)}</div>${q.note ? `<p class="nmx-qnote">${esc(q.note)}</p>` : ''}
          <div class="nmx-opts" role="radiogroup" aria-label="Answer choices">${q.opts.map((o, j) => `<button class="nmx-opt" role="radio" aria-checked="${q.pickd === j}" data-j="${j}"><i>${'ABCD'[j]}</i>${esc(o)}</button>`).join('')}</div></div>
          <div class="nmx-tnav"><button class="nmx-btn" data-prev ${i ? '' : 'disabled'}>Back</button><button class="nmx-btn pri" data-nextq ${q.pickd < 0 ? 'disabled' : ''}>${i === 9 ? 'Finish test' : 'Next'}</button></div>`;
        tick();
        body.querySelector('.nmx-opts').addEventListener('click', e => {
          const b = e.target.closest('[data-j]'); if (!b) return; q.pickd = +b.dataset.j;
          body.querySelectorAll('.nmx-opt').forEach(o => o.setAttribute('aria-checked', String(o === b))); body.querySelector('[data-nextq]').disabled = false;
        });
        body.querySelector('[data-prev]').onclick = () => { i--; show(); };
        body.querySelector('[data-nextq]').onclick = () => { if (i < 9) { i++; show(); } else results(qs, Date.now() - t0); };
      };
      const tick = () => { const el = body.querySelector('.nmx-time'); if (el) { const s = Math.floor((Date.now() - t0) / 1000); el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; } };
      clearInterval(st.timer); st.timer = setInterval(tick, 1000);
      show();
    }
    function results(qs, ms) {
      clearInterval(st.timer);
      const c = course(), right = qs.filter(q => q.opts[q.pickd] === q.show).length, s = Math.round(ms / 1000);
      const best = store('best.' + c.id); if (best == null || right > best) store('best.' + c.id, right);
      const by = {}; for (const q of qs) { const k = q.std + '|' + q.topic; by[k] = by[k] || [0, 0]; by[k][1]++; if (q.opts[q.pickd] === q.show) by[k][0]++; }
      body.innerHTML = `<div class="nmath-card"><div class="nmath-k">${esc(c.name)} practice test results</div>
        <div class="nmx-score"><b>${right}/10</b><span>${right * 10}% · ${Math.floor(s / 60)} min ${s % 60} s${best != null ? ` · best ${Math.max(best, right)}/10` : ''}</span></div>
        <ul class="nmx-std">${Object.entries(by).map(([k, [a, b]]) => { const [sd, tp] = k.split('|'); return `<li><span><code>${esc(sd)}</code>${esc(tp)}</span><span>${a}/${b}</span></li>`; }).join('')}</ul>
        <div class="nmx-qacts"><button class="nmx-btn pri" data-again>New test</button><button class="nmx-btn" data-prac>Practice by topic</button></div></div>
        <div class="nmx-sec"><h3>Review</h3>${qs.map((q, j) => { const ok = q.opts[q.pickd] === q.show; return `<div class="nmx-rev"><div>${j + 1}. ${esc(q.prompt)}</div>
          <p>Your answer: <span class="y${ok ? ' ok' : ''}">${esc(q.opts[q.pickd])}</span>${ok ? '' : ` · Correct answer: <b>${esc(q.show)}</b>`}</p>
          <details><summary>Solution</summary>${exampleHTML(q.prompt, q.steps, q.show).replace('<span>Example</span>', '<span>Question</span>')}</details></div>`; }).join('')}</div>`;
      body.querySelector('[data-again]').onclick = startTest;
      body.querySelector('[data-prac]').onclick = () => { st.mode = 'practice'; paintTop(); render(); };
      scrollTo({ top: 0 });
    }
    function variant(q, k) {
      if (q.kind !== 'num') return undefined;
      const f = q.fmt || (v => (q.show.match(/ (cm²|cm|m|in³|months)$/) ? dec(v) + q.show.match(/ (cm²|cm|m|in³|months)$/)[0] : /\//.test(q.show) ? (Number.isInteger(v) ? n_(v) : frac(Math.round(v * 12), 12)) : dec(v)));
      const a = q.ans, c = [a + 1, a - 1, a * 2, a + 2, -a, a + 10, a / 2, a - 2, a + 5][k % 9];
      const s = f(c); return s === q.show || checkPractice(E, q, s) === true ? undefined : s;
    }
    views.practice = {
      open(gen, courseId) { st.mode = 'practice'; st.course = courseId; st.topic = gen; paintTop(); practice(true); },
      stop() { clearInterval(st.timer); },
    };
    render();
  }
  function openPractice(methodId) {
    const p = practiceFor(methodId); if (!p) return;
    host.setTab('practice'); views.practice.open(p.gen, p.course); scrollTo({ top: 0 });
  }
  const store = (k, v) => { try { if (v === undefined) { const s = localStorage.getItem('nimbusMath.' + k); return s == null ? null : JSON.parse(s); } localStorage.setItem('nimbusMath.' + k, JSON.stringify(v)); } catch { return null; } return null; };

  /* ---------------- Flashcards */
  function mountCards(pane) {
    let deck = null, queue = [], seen = 0, again = 0, total = 0, flipped = false;
    function decks() {
      deck = null;
      pane.innerHTML = `<h1 class="nmx-h1">Flashcards</h1><p class="nmx-lead">Flip a card, then mark it <b>Got it</b> or <b>Again</b>. Cards you miss come back until you know them.</p>
        <div class="nmx-decks">${DECKS.map(d => `<button class="nmx-deck" data-deck="${d.id}"><b>${esc(d.name)}</b><span>${esc(d.desc)}</span><small>${d.cards().length} cards</small></button>`).join('')}</div>`;
      pane.querySelector('.nmx-decks').addEventListener('click', e => { const b = e.target.closest('[data-deck]'); if (b) start(DECKS.find(d => d.id === b.dataset.deck)); });
    }
    function start(d) { deck = d; queue = shuffle(d.cards()); total = queue.length; seen = 0; again = 0; card(); }
    function card() {
      flipped = false;
      if (!queue.length) {
        pane.innerHTML = `<button class="nmx-back" data-decks>← Decks</button><div class="nmath-card"><div class="nmath-k">${esc(deck.name)}</div><h2 class="nmx-mname">Deck complete</h2>
          <p class="nmx-sum">You went through all ${total} cards${again ? `. ${again} needed another look.` : ' and knew every one the first time.'}</p>
          <div class="nmx-qacts"><button class="nmx-btn pri" data-restart>Study again</button><button class="nmx-btn" data-decks>Other decks</button></div></div>`;
        pane.querySelectorAll('[data-decks]').forEach(b => { b.onclick = decks; });
        pane.querySelector('[data-restart]').onclick = () => start(deck);
        return;
      }
      const [front, back] = queue[0], learned = total - queue.length;
      pane.innerHTML = `<button class="nmx-back" data-decks>← Decks</button>
        <div class="nmx-sbar"><b>${esc(deck.name)}</b><span>${learned} of ${total} learned</span></div>
        <div class="nmx-prog"><i style="width:${learned / total * 100}%"></i></div>
        <div class="nmx-fc" tabindex="0" role="button" aria-label="Card. Press to flip."><div class="nmx-fc-in">
          <div class="nmx-fc-face"><small>Front</small>${esc(front)}</div><div class="nmx-fc-face back" aria-hidden="true"><small>Back</small>${esc(back)}</div></div></div>
        <p class="nmx-fhint">Click the card or press Space to flip</p>
        <div class="nmx-facts"><button class="nmx-btn" data-again disabled>Again<kbd>1</kbd></button><button class="nmx-btn pri" data-got disabled>Got it<kbd>2</kbd></button></div>`;
      pane.querySelector('[data-decks]').onclick = decks;
      const fc = pane.querySelector('.nmx-fc');
      fc.onclick = flip; fc.focus({ preventScroll: true });
      pane.querySelector('[data-again]').onclick = () => mark(false);
      pane.querySelector('[data-got]').onclick = () => mark(true);
    }
    function flip() {
      const fc = pane.querySelector('.nmx-fc'); if (!fc) return;
      flipped = !flipped; fc.classList.toggle('flip', flipped);
      fc.querySelector('.back').setAttribute('aria-hidden', String(!flipped)); fc.querySelector('.nmx-fc-face').setAttribute('aria-hidden', String(flipped));
      if (flipped) pane.querySelectorAll('[data-again],[data-got]').forEach(b => { b.disabled = false; });
    }
    function mark(ok) {
      if (!flipped) return;
      const c = queue.shift(); seen++;
      if (!ok) { again++; queue.splice(Math.min(queue.length, 3), 0, c); }
      card();
    }
    addEventListener('keydown', e => {
      if (pane.hidden || !deck || !queue.length || e.target.closest('input,textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'Enter') { if (e.target.closest('button') && !e.target.closest('.nmx-fc')) return; e.preventDefault(); flip(); }
      else if (e.key === '1' || e.key === 'ArrowLeft') mark(false);
      else if (e.key === '2' || e.key === 'ArrowRight') mark(true);
    });
    decks();
  }

  return { guide, mountLibrary, mountPractice, mountCards, openMethod, stop() { views.practice && views.practice.stop(); } };
}

// For scripts/test-learn.mjs.
export const _test = { GENS, COURSES, makeQ, checkPractice, searchMethods, BY_ID };
