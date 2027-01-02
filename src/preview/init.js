// The preview frame: renders the view the designer sends, with the model
// abap2UI5 would send, and reports what the user clicks and drops back to
// the designer (window.parent). A UI5 module, written for UI5 1.71.
sap.ui.define([
  'sap/ui/core/mvc/XMLView',
  'sap/ui/core/mvc/Controller',
  'sap/ui/model/json/JSONModel',
  'sap/m/MessageToast',
], function (XMLView, Controller, JSONModel, MessageToast) {
  'use strict';

  // a new view id per view, never one used before: the next view is
  // created while the current one is still on screen, so a re-render does
  // not flicker - and a view whose destruction left controls behind (a
  // SimpleForm that failed to render keeps its labels registered) can never
  // collide with a later one
  var viewSeq = 0;
  function nextViewId() {
    viewSeq += 1;
    return 'dsg' + viewSeq;
  }
  function destroyView(v) {
    if (!v) return;
    try { v.destroy(); } catch (e) { /* half built - gone either way */ }
  }
  var view = null;
  var pending = null;
  var rendering = false;
  var mode = 'design';
  var selected = null;
  var also = [];
  var empty = [];
  var selectedLabel = '';
  var tools = null;
  var lastXml = null;
  var lastModel = null; // as text: the view's own copy is the user's in Try
  // the control the last click picked, until the designer has answered: it
  // is under the pointer, and nothing scrolls to it
  var justClicked = null;
  // the next view shows another selection than this one (a control just
  // inserted): it is scrolled to
  var reveal = false;

  var PreviewController = Controller.extend('designer.PreviewController', {
    // every event of the view lands here: a toast, as on_event's would
    // - and the designer learns of it, with the model as the user left it
    onEvent: function (name) {
      MessageToast.show('Event ' + name + ' - handled in on_event');
      var data = null;
      try { data = view && view.getModel() ? JSON.parse(JSON.stringify(view.getModel().getData())) : null; } catch (e) { data = null; }
      post({ type: 'event', name: name, model: data });
    },
  });

  var errorBox = document.getElementById('dsg-error');
  var loading = document.getElementById('dsg-loading');
  if (loading) loading.parentNode.removeChild(loading);

  function post(msg) {
    window.parent.postMessage(Object.assign({ source: 'dsg-preview' }, msg), '*');
  }

  function showError(text) {
    errorBox.textContent = text || '';
    errorBox.style.display = text ? 'block' : 'none';
  }

  // the design node a DOM element belongs to: the control ids are the node
  // ids, inside the view's id space (dsg0--<node>), and a list's clones
  // carry their template's id first (dsg0--<cell>-dsg0--<list>-0)
  function nodeIdOf(el) {
    var hit = elementOf(el);
    return hit ? hit.id : null;
  }
  // the element of that node under `el`: its outermost one (a Button's
  // inner parts carry its id too, some parts between them none) - in a
  // bound list the clone of the row that was hit, not the first
  var NODE_ID = /(?:^|-)dsg\d+--(n[0-9a-z]+)/;
  function elementOf(el) {
    while (el && el !== document.body) {
      var m = el.id && NODE_ID.exec(el.id);
      if (m) {
        for (var up = el.parentElement; up && up !== document.body; up = up.parentElement) {
          var n = up.id && NODE_ID.exec(up.id);
          if (n && n[1] !== m[1]) break;
          if (n) el = up;
        }
        return { id: m[1], el: el };
      }
      el = el.parentElement;
    }
    return null;
  }

  // a control repeated per row is on the canvas once per row: the one that
  // was clicked last is the one the frame and the toolbar sit on, by its
  // element's id - with the view's id left open, for the next view has
  // another one
  var clickedRow = {};
  function anyView(id) { return id.replace(/dsg\d+--/g, 'dsg--'); }
  function thisView(id) { return id.replace(/dsg--/g, view.getId() + '--'); }

  function domOf(nodeId) {
    if (!nodeId || !view) return null;
    var prefix = view.getId() + '--' + nodeId;
    return document.getElementById(prefix) || (clickedRow[nodeId] && document.getElementById(thisView(clickedRow[nodeId]))) ||
      document.querySelector('[id^="' + prefix + '-"]');
  }
  // the element of the control under the pointer: of a repeated one the row
  // the pointer is on
  function domAt(hit) {
    return hit && view ? document.getElementById(view.getId() + '--' + hit.id) || hit.el : null;
  }

  function mark(cls, el) {
    var old = document.querySelectorAll('.' + cls);
    for (var i = 0; i < old.length; i++) if (old[i] !== el) old[i].classList.remove(cls);
    if (el) el.classList.add(cls);
  }

  // an empty container takes no room, so nothing could be dropped into
  // it: in design mode it gets some, with a dashed frame
  function markEmpty() {
    var old = document.querySelectorAll('.dsg-empty');
    for (var i = 0; i < old.length; i++) old[i].classList.remove('dsg-empty');
    if (mode !== 'design') return;
    for (var j = 0; j < empty.length; j++) {
      var el = domOf(empty[j]);
      if (el) el.classList.add('dsg-empty');
    }
  }

  function highlight(scroll) {
    markEmpty();
    // Try shows the view as a user has it: no selection on it
    var design = mode === 'design';
    var el = design ? domOf(selected) : null;
    mark('dsg-sel', el);
    // the rest of a selection of several controls
    var old = document.querySelectorAll('.dsg-also');
    for (var i = 0; i < old.length; i++) old[i].classList.remove('dsg-also');
    for (var j = 0; design && j < also.length; j++) {
      var a = domOf(also[j]);
      if (a) a.classList.add('dsg-also');
    }
    if (el && scroll && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    placeTools();
  }

  // the toolbar on the selected control: its name, and select parent / move
  // up / move down / duplicate / delete - the designer does the edit
  function toolButton(action, text, title) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.setAttribute('data-action', action);
    return b;
  }
  function placeTools() {
    if (!tools) {
      tools = document.createElement('div');
      tools.id = 'dsg-tools';
      tools.appendChild(document.createElement('span'));
      tools.appendChild(toolButton('parent', '↖', 'Select parent'));
      tools.appendChild(toolButton('up', '↑', 'Move up'));
      tools.appendChild(toolButton('down', '↓', 'Move down'));
      tools.appendChild(toolButton('dup', '⧉', 'Duplicate'));
      tools.appendChild(toolButton('del', '✕', 'Delete'));
      tools.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('button');
        if (b && selected) post({ type: 'action', action: b.getAttribute('data-action'), id: selected });
      });
      document.body.appendChild(tools);
    }
    var el = domOf(selected);
    if (!el || mode !== 'design') { tools.style.display = 'none'; return; }
    var r = el.getBoundingClientRect();
    // scrolled off the canvas, or in the page without a place on it: a
    // toolbar at the edge would sit on another control
    if (!el.getClientRects().length || r.bottom < 0 || r.top > window.innerHeight) { tools.style.display = 'none'; return; }
    tools.firstChild.textContent = selectedLabel;
    tools.style.display = 'flex';
    var top = r.top - tools.offsetHeight - 4;
    if (top < 2) top = Math.min(r.bottom + 4, window.innerHeight - tools.offsetHeight - 2);
    tools.style.top = Math.max(2, top) + 'px';
    tools.style.left = Math.max(2, Math.min(r.left, window.innerWidth - tools.offsetWidth - 2)) + 'px';
  }
  window.addEventListener('scroll', function () {
    if (tools) placeTools();
    if (!keeping) post({ type: 'scroll' });
  }, true);
  window.addEventListener('resize', function () { if (tools) placeTools(); });
  // UI5 renders a control again on its own - a value of the model changed,
  // a form that lays itself out - and writes its element without the
  // frame: it is drawn again, and the toolbar goes where the control is now
  var redraw = null;
  new MutationObserver(function () {
    if (redraw || mode !== 'design' || !selected) return;
    redraw = setTimeout(function () {
      redraw = null;
      var el = mode === 'design' ? domOf(selected) : null;
      if (el && !el.classList.contains('dsg-sel')) highlight(false);
      else if (tools) placeTools();
    }, 50);
  }).observe(document.getElementById('content'), { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] });

  // A render is a new view, and a new view starts at its top: what was
  // scrolled in the old one is scrolled there again, or every letter typed
  // for a control further down would take it off the screen
  var keeping = false; // the designer hears of no scrolling meanwhile
  function scrolled() {
    var out = [];
    var all = document.querySelectorAll('html, body, #content, #content *');
    for (var i = 0; i < all.length; i++) {
      if (all[i].scrollTop || all[i].scrollLeft) out.push({ el: all[i], id: anyView(all[i].id), top: all[i].scrollTop, left: all[i].scrollLeft });
    }
    return out;
  }
  function scrollAgain(list) {
    list.forEach(function (s) {
      var el = document.documentElement.contains(s.el) ? s.el : s.id && document.getElementById(thisView(s.id));
      if (!el) return;
      if (el.scrollTop !== s.top) el.scrollTop = s.top;
      if (el.scrollLeft !== s.left) el.scrollLeft = s.left;
    });
  }

  // Every render ends - in a view on the canvas, or in an error the
  // designer shows - and releases the next one. Whatever throws on the way
  // (the view's creation, a model, the placing: a renderer that fails on a
  // value) is reported, never swallowed: a render that got stuck used to
  // leave the canvas blank and every later edit unseen.
  var RENDER_TIMEOUT = 20000;
  var renderSeq = 0;
  // what UI5 logged as an error of this view, each once: `rendered` clears
  // the designer's line, so it is said again after it - of a view that only
  // takes another model, what its XML brought up
  var logged = [];
  var xmlErrors = [];
  function isRendered() {
    post({ type: 'rendered' });
    logged.forEach(function (text) { post({ type: 'ui5log', message: text }); });
  }
  function render(msg) {
    if (rendering) { pending = msg; return; }
    lastModel = JSON.stringify(msg.model);
    if (msg.xml === lastXml && view) {
      try {
        logged = xmlErrors.slice();
        view.getModel().setData(msg.model);
        highlight(false);
        showError('');
        isRendered(); // the view on the canvas is the design's again
      } catch (err) {
        fail('The model does not apply', err);
      }
      return;
    }
    rendering = true;
    logged = [];
    var seq = ++renderSeq;
    var done = false;
    function finish() {
      if (done) return;
      done = true;
      rendering = false;
      if (pending) { var next = pending; pending = null; render(next); }
    }
    function fail(what, err) {
      var text = what + ': ' + (err && err.message ? err.message : err);
      showError(text);
      post({ type: 'error', message: text });
    }
    // UI5 that never answers (a control module the CDN does not deliver)
    // would otherwise hold the canvas for ever
    setTimeout(function () {
      if (seq === renderSeq && !done) {
        fail('The view is still loading after ' + (RENDER_TIMEOUT / 1000) + ' seconds', 'a control may not be loading - check the network, or reload the canvas');
        finish();
      }
    }, RENDER_TIMEOUT);
    var promise;
    var id = nextViewId();
    try {
      promise = XMLView.create({ id: id, definition: msg.xml, controller: new PreviewController() });
    } catch (err) {
      fail('The view does not render', err);
      finish();
      return;
    }
    promise.then(function (v) {
      if (done) { destroyView(v); return; } // timed out meanwhile: the next render owns the canvas
      try {
        xmlErrors = logged.slice();
        sandboxSafeUploader();
        v.setModel(new JSONModel(msg.model));
        var places = scrolled();
        keeping = true;
        destroyView(view);
        view = v;
        lastXml = msg.xml;
        // before the browser paints it, so nothing jumps
        v.addEventDelegate({ onAfterRendering: function () { if (keeping && view === v) scrollAgain(places); } });
        v.placeAt('content');
        showError('');
        isRendered();
        setTimeout(function () {
          if (view !== v) return;
          scrollAgain(places);
          highlight(reveal);
          reveal = false;
          setTimeout(function () { if (view === v) keeping = false; }, 50);
        }, 50);
      } catch (err) {
        // the old view is gone or half replaced: say so, the next edit
        // renders anew
        // the new view goes; the old one, when it is still the one on
        // screen, stays the current view
        keeping = false;
        destroyView(v);
        if (view === v || (view && view.bIsDestroyed)) view = null;
        lastXml = null;
        fail('The view does not render', err);
      }
    }, function (err) {
      fail('The view does not render', err);
    }).then(finish, function (err) { fail('The view does not render', err); finish(); });
  }

  // The canvas is sandboxed (index.html: sandbox="allow-scripts", an
  // opaque origin): UI5's FileUploader names its hidden upload frame
  // through that frame's window, which a sandboxed page may not touch, and
  // throws while it renders. The frame is made here, named by its
  // attribute, before the FileUploader asks for it - the canvas never
  // uploads. Once its module is loaded, i.e. once a view used it.
  var uploaderPatched = false;
  function sandboxSafeUploader() {
    var FileUploader = uploaderPatched ? null : sap.ui.require('sap/ui/unified/FileUploader');
    if (!FileUploader) return;
    uploaderPatched = true;
    var prepare = FileUploader.prototype.prepareFileUploadAndIFrame;
    if (typeof prepare !== 'function') return;
    FileUploader.prototype.prepareFileUploadAndIFrame = function () {
      if (!this.oIFrameRef) {
        var frame = document.createElement('iframe');
        frame.style.display = 'none';
        frame.id = this.getId() + '-frame';
        frame.name = frame.id;
        sap.ui.getCore().getStaticAreaRef().appendChild(frame);
        this.oIFrameRef = frame;
      }
      return prepare.apply(this, arguments);
    };
  }

  // the metadata of a control class, the shape tools/ui5-metadata.mjs
  // dumps: properties with their types and enum values, aggregations,
  // the default aggregation, events
  function describe(msg) {
    sap.ui.require(['sap/ui/base/DataType', msg.module], function (DataType, C) {
      try {
        var md = C.getMetadata();
        var props = {};
        var all = md.getAllProperties();
        Object.keys(all).forEach(function (n) {
          var t = DataType.getType(all[n].type);
          var values = t && t.getEnumValues && t.getEnumValues() ? Object.keys(t.getEnumValues()) : undefined;
          props[n] = values ? { type: all[n].type, values: values } : { type: all[n].type };
        });
        var aggs = {};
        var allAggs = md.getAllAggregations();
        Object.keys(allAggs).forEach(function (n) { aggs[n] = { multiple: allAggs[n].multiple, type: allAggs[n].type }; });
        post({ type: 'described', key: msg.key, meta: {
          className: md.getName(), props: props, aggs: aggs,
          defaultAgg: md.getDefaultAggregationName ? md.getDefaultAggregationName() || null : null,
          events: Object.keys(md.getAllEvents()).sort(),
        } });
      } catch (err) {
        post({ type: 'described', key: msg.key, error: String(err && err.message ? err.message : err) });
      }
    }, function (err) {
      post({ type: 'described', key: msg.key, error: 'UI5 has no ' + msg.module + (err && err.message ? ': ' + err.message : '') });
    });
  }

  // the default values of a control class's properties, as text: what a
  // property is when the view does not set it
  function defaults(msg) {
    sap.ui.require([msg.module], function (C) {
      var out = {};
      try {
        var all = C.getMetadata().getAllProperties();
        Object.keys(all).forEach(function (n) {
          var v = all[n].defaultValue;
          if (v !== null && v !== undefined && typeof v !== 'object') out[n] = String(v);
        });
      } catch (err) { /* no metadata - no defaults */ }
      post({ type: 'defaults', key: msg.key, defaults: out });
    }, function () {
      post({ type: 'defaults', key: msg.key, defaults: {} });
    });
  }

  window.addEventListener('message', function (e) {
    var msg = e.data || {};
    if (msg.target !== 'dsg-preview') return;
    // only the editor that frames this page: a view's XML can carry script
    // (core:HTML), which another page must not get to run on this origin
    if (e.source !== window.parent || (location.origin !== 'null' && e.origin !== location.origin)) return;
    if (msg.type === 'describe') {
      describe(msg);
    } else if (msg.type === 'render') {
      mode = msg.mode || mode;
      if ((msg.selected || null) !== selected) reveal = true;
      selected = msg.selected || null;
      also = msg.also || [];
      empty = msg.empty || [];
      selectedLabel = msg.label || '';
      render(msg);
    } else if (msg.type === 'defaults') {
      defaults(msg);
    } else if (msg.type === 'select') {
      var inView = msg.selected === justClicked;
      justClicked = null;
      selected = msg.selected;
      also = msg.also || [];
      selectedLabel = msg.label || '';
      if (!inView && !domOf(selected)) reveal = true; // back by Undo: in the next view
      highlight(!inView);
    } else if (msg.type === 'dragover' || msg.type === 'dragleave' || msg.type === 'drop') {
      dragAt(msg);
    } else if (msg.type === 'mode') {
      // back from Try: what was typed there is not the design's
      if (mode !== 'design' && msg.mode === 'design' && view && view.getModel() && lastModel) view.getModel().setData(JSON.parse(lastModel));
      mode = msg.mode;
      mark('dsg-hover', null);
      highlight(false);
    }
  });

  // design mode: a click selects instead of acting
  ['pointerdown', 'mousedown', 'click', 'dblclick'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (mode !== 'design') return;
      if (errorBox.contains(e.target) || (tools && tools.contains(e.target))) return;
      e.preventDefault();
      e.stopPropagation();
      // a double-click edits the control's text, over the canvas
      if (type === 'dblclick') {
        var hit = elementOf(e.target);
        if (hit) {
          var r = hit.el.getBoundingClientRect();
          post({ type: 'inline', id: hit.id, rect: { left: r.left, top: r.top, width: r.width, height: r.height } });
        }
      }
      if (type === 'click') {
        var at = elementOf(e.target);
        var id = at && at.id;
        var extend = !!(e.ctrlKey || e.metaKey || e.shiftKey);
        if (at) clickedRow[id] = anyView(at.el.id);
        justClicked = id;
        if (id && !extend) { selected = id; also = []; highlight(false); }
        post({ type: 'select', id: id || 'root', extend: extend });
      }
    }, true);
  });

  // on a touch screen UI5 makes its press from the touch itself, before any
  // click: it does not see it (not prevented - the finger still scrolls,
  // and the click above still comes)
  ['touchstart', 'touchend'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (mode === 'design' && !(tools && tools.contains(e.target))) e.stopPropagation();
    }, { capture: true, passive: true });
  });

  // the context menu is the designer's, for the control under the pointer
  document.addEventListener('contextmenu', function (e) {
    if (mode !== 'design') return;
    var id = nodeIdOf(e.target);
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    post({ type: 'context', id: id, x: e.clientX, y: e.clientY });
  }, true);

  document.addEventListener('mouseover', function (e) {
    if (mode !== 'design' || (tools && tools.contains(e.target))) return;
    mark('dsg-hover', domAt(elementOf(e.target)));
  }, true);

  // where on the control the pointer is: the upper quarter means before
  // it, the lower quarter after it, the middle into it (the designer
  // decides whether it takes children - else "into" lands next to it)
  function dropZone(e, el) {
    if (!el) return 'inside';
    var r = el.getBoundingClientRect();
    var y = r.height ? (e.clientY - r.top) / r.height : 0.5;
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside';
  }
  var DROP_CLASSES = ['dsg-drop', 'dsg-drop-before', 'dsg-drop-after'];
  function markDrop(el, zone) {
    DROP_CLASSES.forEach(function (c) { mark(c, null); });
    if (el) el.classList.add(zone === 'before' ? 'dsg-drop-before' : zone === 'after' ? 'dsg-drop-after' : 'dsg-drop');
  }
  // a drag over the canvas: the control under the point is marked, a drop
  // goes to the designer - from the frame's own drag events, or from the
  // designer's shield over the canvas (the frame is sandboxed, and the
  // browser drops nothing from the editor's page into it), as a point
  function dragOver(target, clientY) {
    var el = domAt(elementOf(target));
    markDrop(el || document.getElementById('content'), dropZone({ clientY: clientY }, el));
  }
  function dropOn(target, clientY, data) {
    markDrop(null);
    var hit = elementOf(target);
    if (data && data.indexOf('dsg:') === 0) post({ type: 'drop', data: data, onId: hit ? hit.id : 'root', zone: dropZone({ clientY: clientY }, domAt(hit)) });
  }
  document.addEventListener('dragover', function (e) {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    dragOver(e.target, e.clientY);
  }, true);
  document.addEventListener('dragleave', function (e) {
    if (!e.relatedTarget) markDrop(null);
  }, true);
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    e.stopPropagation();
    dropOn(e.target, e.clientY, e.dataTransfer && e.dataTransfer.getData('text/plain'));
  }, true);
  function dragAt(msg) {
    var x = Number(msg.x);
    var y = Number(msg.y);
    if (msg.type === 'dragleave' || isNaN(x) || isNaN(y)) { markDrop(null); return; }
    // the toolbar lies over the view, the drag goes to what is under it
    var target = document.elementsFromPoint(x, y).filter(function (el) { return !(tools && tools.contains(el)); })[0] || null;
    if (msg.type === 'drop') dropOn(target, y, String(msg.data || ''));
    else dragOver(target, y);
  }

  document.addEventListener('keydown', function (e) {
    // the designer's shortcuts work while the preview has the focus; in Try
    // the keys are the app's, but for the two that change no design and
    // that the browser would take itself (save the page, its search)
    // (Ctrl+Alt is AltGr, and a Cyrillic or Greek letter goes by its key:
    // letterOf( ) in src/ui/keys.js)
    var ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
    var name = ctrl && /^[\u0370-\u1dff\u3000-\uffff]$/.test(e.key) && /^Key[A-Z]$/.test(e.code || '') ? e.code.slice(3).toLowerCase() : e.key;
    var key = String(name || '').toLowerCase();
    if (mode !== 'design' && !(ctrl && (key === 's' || key === 'k'))) return;
    if (ctrl && /^[skdzy]$/.test(key)) e.preventDefault();
    post({ type: 'key', key: name, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey });
  });

  // what UI5 logs as an error (an invalid value for a property, a binding
  // it cannot parse, a renderer that gave up) reaches the designer too -
  // the canvas may look fine or empty and nobody knows why
  sap.ui.require(['sap/base/Log'], function (Log) {
    Log.addLogListener({
      onLogEntry: function (entry) {
        if (entry.level > Log.Level.ERROR) return;
        var text = String(entry.message || '');
        if (/Parameters: The following parameters|Could not load theme parameters from|could not be loaded from|sap-ui-version\.json/.test(text)) return; // local trees, not the view
        text = text.slice(0, 300);
        if (logged.indexOf(text) >= 0) return;
        logged.push(text);
        post({ type: 'ui5log', message: text });
      },
    });
  });

  // an error after the view was created - in a renderer, a formatter, an
  // event - would otherwise end in the console only
  window.addEventListener('error', function (e) {
    var text = e.message || String(e.error || 'error');
    showError('The view failed at runtime: ' + text);
    post({ type: 'error', message: text, runtime: true });
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    var text = r && r.message ? r.message : String(r);
    showError('The view failed at runtime: ' + text);
    post({ type: 'error', message: text, runtime: true });
  });

  // Horizon exists from 1.102 on: a UI5 of your own (?ui5=<URL>) that
  // turns out older gets Quartz, as a version from the CDN does
  var minor = /^1\.(\d+)\./.exec(sap.ui.version);
  var core = sap.ui.getCore();
  var noHorizon = !!(minor && Number(minor[1]) < 102);
  // Horizon, light or dark, on a UI5 that has it - Quartz on one that has not
  var themeFor = function (theme) {
    if (!noHorizon) return theme;
    return theme === 'sap_horizon' ? 'sap_fiori_3' : theme === 'sap_horizon_dark' ? 'sap_fiori_3_dark' : theme;
  };
  var booted = core.getConfiguration().getTheme();
  if (themeFor(booted) !== booted) core.applyTheme(themeFor(booted));
  // the editor's appearance changed and the canvas follows it (Auto): the
  // theme switches in place, UI5 does not boot again
  window.addEventListener('message', function (e) {
    var msg = e.data || {};
    if (msg.target !== 'dsg-preview' || msg.type !== 'theme' || e.source !== window.parent) return;
    if (location.origin !== 'null' && e.origin !== location.origin) return;
    var next = themeFor(String(msg.theme || '').replace(/[^\w]/g, ''));
    if (next && next !== core.getConfiguration().getTheme()) core.applyTheme(next);
  });

  // `theme`: the one UI5 runs - its default, when it does not have the one
  // asked for (Belize on a newer release); `page`: this page load, so the
  // editor tells a `ready` said twice from that of the next canvas
  var page = Date.now().toString(36) + Math.random().toString(36).slice(2);
  function ready() {
    post({ type: 'ready', version: sap.ui.version, theme: core.getConfiguration().getTheme(), page: page });
  }
  // the editor may have started this frame before it listened (index.html):
  // it says hello once it does, and hears `ready` again
  window.addEventListener('message', function (e) {
    var msg = e.data || {};
    if (msg.target !== 'dsg-preview' || msg.type !== 'hello' || e.source !== window.parent) return;
    ready();
  });
  ready();
});
