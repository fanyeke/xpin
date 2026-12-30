import React, {useMemo, useState} from 'react';
import {StyleSheet} from 'react-native';
import {WebView} from 'react-native-webview';
import {cardDocumentHtml} from './cardDocument';
import type {Card} from './types';
import type {ThemeManifest} from './themeVars';

/**
 * Reports the rendered height so the card can size itself instead of scrolling inside the deck.
 *
 * Only the `.card` element is measured: `documentElement.scrollHeight` is the viewport height
 * whenever the content is shorter than the WebView, so the card reported its own height back to
 * itself and every list card grew to a full screen (issue #27 N3). A `ResizeObserver` on the same
 * element re-reports when fonts or images change the content height.
 */
const HEIGHT_SCRIPT =
  '(function(){' +
  'var card=document.querySelector(".card");' +
  'function report(){if(!card||!window.ReactNativeWebView)return;' +
  'var h=Math.ceil(card.getBoundingClientRect().height);' +
  'if(h>0)window.ReactNativeWebView.postMessage(String(h));}' +
  'if(window.ResizeObserver&&card){new ResizeObserver(report).observe(card);}' +
  'document.addEventListener("DOMContentLoaded",report);' +
  'report();})();true;';

const MIN_HEIGHT = 60;

type Props = {
  card: Card;
  theme: ThemeManifest | null;
  testID?: string;
};

/**
 * Renders the card body with react-native-webview. Everything the computer owns (the HTML) is
 * sanitized first; everything else on the card — template marker, time, evidence, feedback — stays
 * native so a card can never draw its own controls (design/index.html「卡片模板」).
 */
export function CardHtml({card, theme, testID}: Props) {
  const html = useMemo(() => cardDocumentHtml(card, theme), [card, theme]);
  const [height, setHeight] = useState<number>(MIN_HEIGHT);

  return (
    <WebView
      testID={testID}
      source={{html}}
      originWhitelist={['about:blank']}
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      javaScriptEnabled
      domStorageEnabled={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      mixedContentMode="never"
      injectedJavaScript={HEIGHT_SCRIPT}
      onMessage={event => {
        const measured = Number(event.nativeEvent.data);
        if (Number.isFinite(measured) && measured > 0) setHeight(measured);
      }}
      onShouldStartLoadWithRequest={request => request.url === 'about:blank'}
      style={[styles.webview, {height}]}
    />
  );
}

const styles = StyleSheet.create({
  webview: {
    backgroundColor: 'transparent',
  },
});
