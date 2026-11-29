// The panel's own strings. Orca's language packs translate Orca's interface, not a plugin's, so
// the panel picks its table from `env.locale` (Korean for ko*, English otherwise).
const en = {
  title: 'Durumari Context',
  refresh: 'Refresh',
  signedOutTitle: 'Sign in to Durumari',
  signedOutAccount: 'Sign in to your Durumari account in Settings > Account, then refresh.',
  signedOutBrowser:
    'Sign in with your Durumari account in your browser. Orca keeps the sign-in in its encrypted secrets.',
  signInBrowser: 'Sign in with browser',
  signInWaiting: 'Finish signing in in your browser. This panel updates by itself.',
  signInOpenAgain: 'Open the sign-in page',
  signInCancel: 'Cancel',
  signedInAs: 'Signed in as {account}',
  signedOutToken:
    "Developer token mode: paste an access token for the server set in this plugin's settings.",
  tokenLabel: 'Access token',
  tokenSave: 'Save token',
  signOut: 'Forget token',
  signOutBrowser: 'Sign out',
  cloud: 'Cloud',
  space: 'Space',
  choose: 'Choose…',
  searchLabel: 'Search Context',
  searchPlaceholder: 'Search Context (2+ characters)',
  results: 'Search results',
  noResults: 'Nothing matched.',
  documents: 'Documents',
  noDocuments: 'This space has no documents yet.',
  loadMore: 'Load more',
  back: 'Back',
  loading: 'Loading',
  partial: 'Only the start of this document is shown.',
  revision: 'Revision',
  errorTitle: 'Could not reach Durumari',
  errorTitleGeneric: 'Something went wrong',
  noClouds: 'You are not in any cloud yet.',
  errors: {
    signed_out: 'Your sign-in has expired. Sign in again.',
    network: 'The Durumari server did not answer. Check your connection.',
    invalid_base_url: 'The Durumari server setting must be an https address.',
    query_too_short: 'Type at least two characters.',
    empty_token: 'Paste a token first.',
    dev_only: 'Pasted tokens are for development only.',
    project_unavailable: 'This space is not available to you.',
    not_found: 'This document is no longer available.',
    access_denied: 'Sign-in was cancelled in the browser.',
    expired: 'The sign-in page expired. Start again.',
    cancelled: 'Sign-in was cancelled.',
    invalid_grant: 'The sign-in could not be confirmed. Start again.',
    rate_limited: 'Too many sign-in attempts. Wait a few minutes and try again.',
    secrets_unavailable:
      "Orca can't keep secrets on this computer (no OS key store), so it can't stay signed in.",
    sign_in_unavailable: 'Could not start the sign-in on this computer.',
    use_app_account: 'Sign in from Settings > Account.'
  } as Record<string, string>,
  errorFallback: 'Something went wrong ({code}).'
}

type Strings = typeof en

const ko: Strings = {
  title: '두루마리 Context',
  refresh: '새로 고침',
  signedOutTitle: '두루마리에 로그인하세요',
  signedOutAccount: '설정 > 계정에서 두루마리 계정으로 로그인한 뒤 새로 고침하세요.',
  signedOutBrowser:
    '브라우저에서 두루마리 계정으로 로그인하세요. 로그인은 Orca의 암호화된 비밀 저장소에 보관됩니다.',
  signInBrowser: '브라우저로 로그인',
  signInWaiting: '브라우저에서 로그인을 마치세요. 이 패널은 저절로 바뀝니다.',
  signInOpenAgain: '로그인 페이지 열기',
  signInCancel: '취소',
  signedInAs: '{account} 계정으로 로그인됨',
  signedOutToken: '개발자 토큰 모드: 플러그인 설정의 서버에 쓸 액세스 토큰을 붙여 넣으세요.',
  tokenLabel: '액세스 토큰',
  tokenSave: '토큰 저장',
  signOut: '토큰 지우기',
  signOutBrowser: '로그아웃',
  cloud: '구름',
  space: '공간',
  choose: '선택…',
  searchLabel: 'Context 검색',
  searchPlaceholder: 'Context 검색 (두 글자 이상)',
  results: '검색 결과',
  noResults: '찾은 문서가 없습니다.',
  documents: '문서',
  noDocuments: '이 공간에는 아직 문서가 없습니다.',
  loadMore: '더 보기',
  back: '뒤로',
  loading: '불러오는 중',
  partial: '문서의 앞부분만 보여 줍니다.',
  revision: '버전',
  errorTitle: '두루마리에 연결하지 못했습니다',
  errorTitleGeneric: '문제가 생겼습니다',
  noClouds: '아직 참여한 구름이 없습니다.',
  errors: {
    signed_out: '로그인이 만료되었습니다. 다시 로그인하세요.',
    network: '두루마리 서버가 응답하지 않습니다. 연결을 확인하세요.',
    invalid_base_url: '두루마리 서버 설정은 https 주소여야 합니다.',
    query_too_short: '두 글자 이상 입력하세요.',
    empty_token: '토큰을 먼저 붙여 넣으세요.',
    dev_only: '토큰 붙여 넣기는 개발용입니다.',
    project_unavailable: '이 공간을 볼 수 없습니다.',
    not_found: '이 문서는 더 이상 없습니다.',
    access_denied: '브라우저에서 로그인을 취소했습니다.',
    expired: '로그인 페이지가 만료되었습니다. 다시 시작하세요.',
    cancelled: '로그인을 취소했습니다.',
    invalid_grant: '로그인을 확인하지 못했습니다. 다시 시작하세요.',
    rate_limited: '로그인 시도가 너무 많습니다. 몇 분 뒤 다시 시도하세요.',
    secrets_unavailable: '이 컴퓨터에는 OS 키 저장소가 없어 로그인을 보관할 수 없습니다.',
    sign_in_unavailable: '이 컴퓨터에서 로그인을 시작하지 못했습니다.',
    use_app_account: '설정 > 계정에서 로그인하세요.'
  },
  errorFallback: '문제가 생겼습니다 ({code}).'
}

export function stringsFor(locale: string | undefined): Strings {
  return (locale ?? '').toLowerCase().startsWith('ko') ? ko : en
}

export function errorText(strings: Strings, code: string, serverMessage?: string | null): string {
  return strings.errors[code] ?? serverMessage ?? strings.errorFallback.replace('{code}', code)
}
