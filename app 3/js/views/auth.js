/* AUTH — full-screen sign-in split (a quiet door, a confident statement). */
(function (w) {
  var U = w.UI;
  function render(root) {
    root.innerHTML =
      '<div class="auth">' +
        '<div class="auth__brand">' +
          '<div class="row gap2"><span class="brand__mark"><i></i></span><span>Atmos</span></div>' +
          '<div><div class="eyebrow">— PRECISION AI FOR INSTITUTIONS</div>' +
            '<div class="auth__line">Delegate the repetitive work. <span>Keep the judgement.</span></div></div>' +
          '<div class="row gap1">' + Array.from({ length: 9 }).map(function (_, i) { return '<span></span>'; }).join('') + '</div>' +
        '</div>' +
        '<div class="auth__form"><div><h2>Sign in</h2><p class="faint">Welcome back. Use your work account.</p>' +
          '<div class="field"><span class="label">Work email</span><input class="input" id="auth-email" value="alberto@acme.co"></div>' +
          '<div class="field"><div class="row between"><span class="label">Password</span><a class="bracket" href="javascript:void 0" data-forgot>Forgot?</a></div><input class="input" type="password" value="••••••••••••"></div>' +
          '<button class="btn btn--primary btn--pill btn--lg" id="auth-continue">Continue ' + w.icon('arrowR', 14) + '</button>' +
          '<div class="auth__or"><span class="hairline grow"></span><span class="eyebrow">OR</span><span class="hairline grow"></span></div>' +
          '<button class="btn btn--pill btn--lg" id="auth-sso">' + w.icon('settings', 14) + 'Continue with SSO</button>' +
          '<p class="faint">New to Atmos? <a class="bracket" href="javascript:void 0" data-req>Request access</a></p>' +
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
