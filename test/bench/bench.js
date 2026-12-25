/* initialization */

window.onload = function() {
  // set params
  let maxIter = 1000;
  let target = { x: -1.7490863748149415, y: -1e-25, dx: 3e-15, dy: 2e-15 };

  // A stale cached bench.js can be paired with a fresh bench.html (or vice versa),
  // which surfaces as "Can't find variable: Double". Say so instead of throwing.
  const missing = ['Double', 'withDoubleJs', 'mandelbrotSplitTest'].filter(
    (name) => typeof globalThis[name] === 'undefined'
  );
  if (missing.length > 0) {
    document.getElementById('title').textContent = 'Benchmark unavailable';
    document.getElementById('stale').style.display = 'block';
    console.error('bench.js is out of date: missing ' + missing.join(', '));
    return;
  }

  // A CDN script that failed to load must not take the whole page down.
  const loaded = (name) => {
    if (typeof globalThis[name] !== 'undefined') return true;
    console.warn(name + ' failed to load, skipping it');
    return false;
  };
  const hasBigFloat = typeof bigfloat !== 'undefined';

  document.getElementById('title').innerHTML = 'Drawing split test...';
  setTimeout(() => {
    drawSplitTest(withDoubleJs, withNumber, maxIter, target);
    document.getElementById('title').innerHTML = 'Benchmarking...';

    setTimeout(() => {
      // set equal precision and params
      if (typeof Big !== 'undefined') Big.DP = 31;
      if (typeof Decimal !== 'undefined') Decimal.set({ precision: 31 });
      if (typeof BigNumber !== 'undefined') BigNumber.set({ DECIMAL_PLACES: 31 });

      // benchmark
      let popups = document.getElementsByClassName('bench-popup');
      popups[0].style.display = 'block';
      let now = () => (typeof performance !== 'undefined') ? performance.now() : Date.now();
      let calculators = [withDoubleJs];
      if (loaded('BigNumber')) calculators.push(withBigNumberJs);
      if (loaded('Decimal')) calculators.push(withDecimalJs);
      if (loaded('Big')) calculators.push(withBigJs);
      if (hasBigFloat) calculators.push(withBigFloat32);
      else console.warn('bigfloat failed to load, skipping it');

      calculators.forEach(calculator => {
        let start = now();
        let end = start;
        let counter = 0;
        while (end < start + 1000) {
          counter++;
          draw(calculator, maxIter, target);
          end = now();
        }
        calculator.benchmark = (end - start) / counter;
      });

      // draw charts
      drawCharts(calculators);
      document.getElementById('title').innerHTML = 'Split test and benchmark';
    }, 10);
  }, 10);
};

/* different calculators */

function withNumber(maxIter, target, buffer, pixel) {
  let iter = 0;
  let x = 0, y = 0;
  let xx = 0, xy = 0, yy = 0;
  let cx = target.x - target.dx + 2 * target.dx * pixel.i / buffer.width;
  let cy = target.y + target.dy - 2 * target.dy * pixel.j / buffer.height;
  while (iter++ < maxIter && xx + yy < 4) {
    x = xx - yy + cx;
    y = xy + xy + cy;
    xx = x * x;
    yy = y * y;
    xy = x * y;
  }
  colorizer(maxIter, iter - 1, buffer, pixel);
}

const _zx = new Double();
const _zy = new Double();
const _cx = new Double();
const _cy = new Double();
const _tmp = new Double();

function withDoubleJs(maxIter, target, buffer, pixel) {
  const D = Double;
  let iter = 0;
  _zx.set(0.0, 0.0);
  _zy.set(0.0, 0.0);
  _tmp.set(target.dx, 0.0).mulNumber(2 * pixel.i).divNumber(buffer.width);
  _cx.set(target.x, 0.0).subNumber(target.dx).add(_tmp);
  _tmp.set(target.dy, 0.0).mulNumber(2 * pixel.j).divNumber(buffer.height);
  _cy.set(target.y, 0.0).addNumber(target.dy).sub(_tmp);
  while (iter++ < maxIter && (_zx.hi * _zx.hi + _zy.hi * _zy.hi) < 4.0) {
    D.csqrAdd(_zx, _zy, _cx, _cy);
  }
  colorizer(maxIter, iter - 1, buffer, pixel);
}

function withDecimalJs(maxIter, target, buffer, pixel) {
  let iter = 0;
  let x = new Decimal(0), y = new Decimal(0);
  let xx = new Decimal(0), xy = new Decimal(0), yy = new Decimal(0);
  let tx = new Decimal(target.x), ty = new Decimal(target.y);
  let tdx = new Decimal(target.dx), tdy = new Decimal(target.dy);
  let cx = tx.sub(tdx).add(tdx.mul(2 * pixel.i).div(buffer.width));
  let cy = ty.add(tdy).sub(tdy.mul(2 * pixel.j).div(buffer.height));
  while (iter++ < maxIter && xx.add(yy).lt(4)) {
    x = xx.sub(yy).add(cx);
    y = xy.add(xy).add(cy);
    xx = x.mul(x);
    yy = y.mul(y);
    xy = x.mul(y);
  }
  colorizer(maxIter, iter - 1, buffer, pixel);
}

function withBigNumberJs(maxIter, target, buffer, pixel) {
  let BN = BigNumber;
  let iter = 0;
  let x = new BN(0), y = new BN(0);
  let xx = new BN(0), xy = new BN(0), yy = new BN(0);
  let tx = new BN(target.x), ty = new BN(target.y);
  let tdx = new BN(target.dx), tdy = new BN(target.dy);
  let cx = tx.minus(tdx).plus(tdx.times(2 * pixel.i).div(buffer.width)).dp(31);
  let cy = ty.plus(tdy).minus(tdy.times(2 * pixel.j).div(buffer.height)).dp(31);
  while (iter++ < maxIter && xx.plus(yy).lt(4)) {
    x = xx.minus(yy).plus(cx);
    y = xy.plus(xy).plus(cy);
    xx = x.times(x).dp(31);
    yy = y.times(y).dp(31);
    xy = x.times(y).dp(31);
  }
  colorizer(maxIter, iter - 1, buffer, pixel);
}
function withBigJs(maxIter, target, buffer, pixel) {
  let iter = 0;
  let x = new Big(0), y = new Big(0);
  let xx = new Big(0), xy = new Big(0), yy = new Big(0);
  let tx = new Big(target.x), ty = new Big(target.y);
  let tdx = new Big(target.dx), tdy = new Big(target.dy);
  let cx = tx.sub(tdx).add(tdx.mul(2 * pixel.i).div(buffer.width)).round(31);
  let cy = ty.add(tdy).sub(tdy.mul(2 * pixel.j).div(buffer.height)).round(31);
  while (iter++ < maxIter && xx.add(yy).lt(4)) {
    x = xx.sub(yy).add(cx);
    y = xy.add(xy).add(cy);
    xx = x.mul(x).round(31);
    yy = y.mul(y).round(31);
    xy = x.mul(y).round(31);
  }
  colorizer(maxIter, iter - 1, buffer, pixel);
}

function withBigFloat32(maxIter, target, buffer, pixel) {
  let BF = bigfloat.BigFloat32;
  let iter = 0;
  let x = new BF(0), y = new BF(0);
  let xx = new BF(0), xy = new BF(0), yy = new BF(0);
  let tx = new BF(target.x), ty = new BF(target.y);
  let tdx = new BF(target.dx), tdy = new BF(target.dy);
  let cx = tx.sub(tdx).add(tdx.mul(2 * pixel.i).mul(1 / buffer.width)).round(31);
  let cy = ty.add(tdy).sub(tdy.mul(2 * pixel.j).mul(1 / buffer.height)).round(31);
  while (iter++ < maxIter && xx.add(yy).cmp(4) < 0) {
    x = xx.sub(yy).add(cx);
    y = xy.add(xy).add(cy);
    xx = x.mul(x).round(31);
    yy = y.mul(y).round(31);
    xy = x.mul(y).round(31);
  }
  colorizer(maxIter, iter - 1, buffer, pixel);
}

/* mandelbrot drawing */

function colorizer(maxIter, iter, buffer, pixel) {
  let color = (iter === maxIter) ? 0 : 256 * (maxIter - (iter * 25) % maxIter) / maxIter;
  buffer.data[pixel.id++] = color;
  buffer.data[pixel.id++] = color;
  buffer.data[pixel.id++] = color;
  buffer.data[pixel.id++] = 255;
}

function mandelbrot(calculator, maxIter, target, buffer, pixel) {
  for (pixel.j = 0; pixel.j < buffer.height; pixel.j++) {
    for (pixel.i = 0; pixel.i < buffer.width; pixel.i++) {
      calculator(maxIter, target, buffer, pixel);
    }
  }
}

function mandelbrotSplitTest(calculator1, calculator2, maxIter, target, buffer, pixel) {
  for (pixel.j = 0; pixel.j < buffer.height; pixel.j++) {
    for (pixel.i = 0; pixel.i < buffer.width; pixel.i++) {
      if (pixel.i / buffer.width > pixel.j / buffer.height) {
        calculator1(maxIter, target, buffer, pixel);
      } else {
        calculator2(maxIter, target, buffer, pixel);
      }
    }
  }
}

function draw(calculator, maxIter, target) {
  let canvas = document.getElementById(calculator.name);
  let buffer = canvas.getContext('2d').createImageData(canvas.width, canvas.height);
  let pixel = { i: 0, j: 0, id: 0 };
  mandelbrot(calculator, maxIter, target, buffer, pixel);
  canvas.getContext('2d').putImageData(buffer, 0, 0);
}

function drawSplitTest(calc1, calc2, maxIter, target) {
  let canvas = document.getElementById('split-test');
  let ctx = canvas.getContext('2d');
  let pixel = { i: 0, j: 0, id: 0 };
  let buffer = ctx.createImageData(canvas.width, canvas.height);
  mandelbrotSplitTest(calc1, calc2, maxIter, target, buffer, pixel);
  ctx.putImageData(buffer, 0, 0);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(buffer.width, buffer.height);
  ctx.stroke();
  ctx.font = 'bold 12px Open Sans';
  ctx.fillStyle = '#FFF';
  ctx.fillText(calc1.name.slice(4), canvas.width - 56, 15);
  ctx.fillText(calc2.name.slice(4), 6, canvas.height - 8);
}

/* chart drawing */

function drawCharts(calculators) {
  google.charts.load('current', { packages: ['bar'] });
  google.charts.setOnLoadCallback(drawChart);
  function drawChart() {
    let array = [['', 'ms']];
    calculators.forEach(calc => array.push([calc.name.slice(4), calc.benchmark]));
    let data = google.visualization.arrayToDataTable(array);
    let options = { bars: 'horizontal' };
    let chart = new google.charts.Bar(document.getElementById('bar-chart'));
    chart.draw(data, google.charts.Bar.convertOptions(options));
  }

  document.getElementById('title').innerHTML = 'Split test and benchmark';
}
