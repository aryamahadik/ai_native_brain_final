/* AUTH — full-screen sign-in split (a quiet door, a confident statement). */
(function (w) {
  var U = w.UI;
  function render(root) {
    root.innerHTML =
      '<div class="auth">' +
        '<div class="auth__brand">' +
          '<div class="row gap2"><span class="brand__mark" style="width:30px;height:30px"><i style="width:13px;height:13px"></i></span><span style="font-size:17px;font-weight:600;color:#fff;letter-spacing:-.02em">Atmos</span></div>' +
          '<div><div class="eyebrow" style="margin-bottom:18px">— PRECISION AI FOR INSTITUTIONS</div>' +
            '<div class="auth__line">Delegate the repetitive work. <span style="color:var(--on-panel-2)">Keep the judgement.</span></div></div>' +
          '<div class="row gap1">' + Array.from({ length: 9 }).map(function (_, i) { return '<span style="width:6px;height:6px;border-radius:50%;background:' + (i === 2 ? 'var(--accent)' : 'rgba(255,255,255,.18)') + '"></span>'; }).join('') + '</div>' +
        '</div>' +
        '<div class="auth__form"><div style="width:300px"><h2 style="font-size:22px;margin-bottom:6px">Sign in</h2><p class="faint" style="font-size:var(--t-sm);margin-bottom:22px">Welcome back. Use your work account.</p>' +
          '<div class="field" style="margin-bottom:14px"><span class="label">Work email</span><input class="input" id="auth-email" value="alberto@acme.co" style="height:38px"></div>' +
          '<div class="field" style="margin-bottom:18px"><div class="row between"><span class="label">Password</span><a class="bracket" href="javascript:void 0" style="font-size:var(--t-xs)" data-forgot>Forgot?</a></div><input class="input" type="password" value="••••••••••••" style="height:38px"></div>' +
          '<button class="btn btn--primary btn--pill btn--lg" id="auth-continue" style="width:100%;justify-content:center">Continue ' + w.icon('arrowR', 14) + '</button>' +
          '<div class="auth__or"><span class="hairline grow"></span><span class="eyebrow">OR</span><span class="hairline grow"></span></div>' +
          '<button class="btn btn--pill btn--lg" id="auth-sso" style="width:100%;justify-content:center">' + w.icon('settings', 14) + 'Continue with SSO</button>' +
          '<p class="faint" style="font-size:var(--t-sm);margin-top:20px;text-align:center">New to Atmos? <a class="bracket" href="javascript:void 0" data-req>Request access</a></p>' +
        '</div></div>' +
      '</div>';
    U.$('#auth-continue', root).addEventListener('click', function () { U.toast('Signed in', { kind: 'success' }); location.hash = '#/dashboard'; });
    U.$('#auth-sso', root).addEventListener('click', function () { U.toast('Redirecting to SSO…', { kind: 'accent' }); setTimeout(function () { location.hash = '#/dashboard'; }, 700); });
    U.$('[data-forgot]', root) && U.$('[data-forgot]', root).addEventListener('click', function () { U.toast('Password reset link sent'); });
    U.$('[data-req]', root) && U.$('[data-req]', root).addEventListener('click', function () { U.toast('Request access (prototype)'); });
  }
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.auth = render;
})(window);
