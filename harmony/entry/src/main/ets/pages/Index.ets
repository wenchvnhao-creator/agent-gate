import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { promptAction } from '@kit.ArkUI';

const PREFS_NAME: string = 'agent_gate_prefs';
const KEY_SERVER: string = 'server_url';
const DEFAULT_SERVER: string = 'https://gate.example.com';

/**
 * agent-gate 鸿蒙 PC 壳应用（ArkTS + ArkWeb）。
 *
 * 设计取舍：
 *   · 业务界面完全复用网关自带控制台（服务端渲染，含浅/深主题、审批决策驾驶舱、审计时间线）；
 *   · 原生部分只负责：服务器地址配置（本地 preferences）、原生窗口工具栏、错误兜底、在系统浏览器打开；
 *   · 不在 App 内保存任何审批/审计数据，不保存生产凭据（凭据只在网关服务端）；
 *   · 所有业务请求走 Web 组件，Cookie/CSRF 与浏览器一致。
 */
@Entry
@Component
struct Index {
  @State private origin: string = '';
  @State private targetUrl: string = '';
  @State private inputUrl: string = DEFAULT_SERVER;
  @State private showSetup: boolean = true;
  @State private loading: boolean = true;
  @State private canBack: boolean = false;
  @State private canForward: boolean = false;
  @State private errorText: string = '';
  private controller: webview.WebviewController = new webview.WebviewController();
  private prefs: preferences.Preferences | undefined = undefined;

  async aboutToAppear(): Promise<void> {
    try {
      const context = getContext(this) as common.UIAbilityContext;
      this.prefs = await preferences.getPreferences(context, PREFS_NAME);
      const saved = await this.prefs.get(KEY_SERVER, '') as string;
      if (saved !== '') {
        this.applyServer(saved);
        return;
      }
    } catch (e) {
      // 首次运行或偏好读取失败：显示设置面板
    }
    this.inputUrl = DEFAULT_SERVER;
  }

  private normalize(input: string): string {
    let value: string = input.trim();
    if (value === '') {
      return '';
    }
    if (!value.startsWith('http://') && !value.startsWith('https://')) {
      value = 'https://' + value;
    }
    while (value.endsWith('/')) {
      value = value.slice(0, value.length - 1);
    }
    return value;
  }

  private applyServer(server: string): void {
    const origin: string = this.normalize(server);
    if (origin === '') {
      promptAction.showToast({ message: '请输入网关地址' });
      return;
    }
    this.origin = origin;
    this.targetUrl = origin + '/ui/';
    this.inputUrl = origin;
    this.showSetup = false;
    this.loading = true;
    this.errorText = '';
  }

  private async saveServer(): Promise<void> {
    const origin: string = this.normalize(this.inputUrl);
    if (origin === '') {
      promptAction.showToast({ message: '请输入网关地址' });
      return;
    }
    this.applyServer(origin);
    try {
      if (this.prefs === undefined) {
        const context = getContext(this) as common.UIAbilityContext;
        this.prefs = await preferences.getPreferences(context, PREFS_NAME);
      }
      await this.prefs.put(KEY_SERVER, origin);
      await this.prefs.flush();
    } catch (e) {
      // 本地持久化失败不影响本次使用
    }
  }

  private openSetup(): void {
    this.inputUrl = this.origin !== '' ? this.origin : DEFAULT_SERVER;
    this.showSetup = true;
  }

  private goBack(): void {
    if (this.canBack) {
      this.controller.backward();
    }
  }

  private goForward(): void {
    if (this.canForward) {
      this.controller.forward();
    }
  }

  private reload(): void {
    this.errorText = '';
    this.loading = true;
    try {
      this.controller.refresh();
    } catch (e) {
      // Web 尚未挂载
    }
  }

  private goHome(): void {
    this.errorText = '';
    try {
      this.controller.loadUrl(this.targetUrl);
    } catch (e) {
      // Web 尚未挂载
    }
  }

  private openInBrowser(): void {
    if (this.origin === '') {
      return;
    }
    const context = getContext(this) as common.UIAbilityContext;
    context.startAbility({
      action: 'ohos.want.action.viewData',
      uri: this.origin,
      entities: ['entity.system.browsable']
    }).catch(() => {
      promptAction.showToast({ message: '无法打开系统浏览器' });
    });
  }

  build() {
    Column() {
      // 原生工具栏（桌面端：后退/前进/刷新/主页/在浏览器打开/设置）
      Row() {
        Button('◀')
          .fontSize(14).height(32).width(40)
          .backgroundColor('#171B22')
          .fontColor(this.canBack && !this.showSetup ? '#E8ECF2' : '#4B5563')
          .enabled(this.canBack && !this.showSetup)
          .margin({ right: 6 })
          .onClick(() => this.goBack())
        Button('▶')
          .fontSize(14).height(32).width(40)
          .backgroundColor('#171B22')
          .fontColor(this.canForward && !this.showSetup ? '#E8ECF2' : '#4B5563')
          .enabled(this.canForward && !this.showSetup)
          .margin({ right: 6 })
          .onClick(() => this.goForward())
        Button('刷新')
          .fontSize(13).height(32).padding({ left: 10, right: 10 })
          .backgroundColor('#171B22').fontColor('#E8ECF2')
          .enabled(!this.showSetup)
          .margin({ right: 6 })
          .onClick(() => this.reload())
        Button('主页')
          .fontSize(13).height(32).padding({ left: 10, right: 10 })
          .backgroundColor('#171B22').fontColor('#E8ECF2')
          .enabled(!this.showSetup)
          .margin({ right: 6 })
          .onClick(() => this.goHome())
        Text(this.origin !== '' ? this.origin : '未配置服务器')
          .fontSize(13).fontColor('#A3ADBB')
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1)
          .margin({ left: 8, right: 8 })
        Button('在浏览器打开')
          .fontSize(13).height(32).padding({ left: 10, right: 10 })
          .backgroundColor('#171B22').fontColor('#E8ECF2')
          .enabled(this.origin !== '')
          .margin({ right: 6 })
          .onClick(() => this.openInBrowser())
        Button('设置')
          .fontSize(13).height(32).padding({ left: 10, right: 10 })
          .backgroundColor('#171B22').fontColor('#E8ECF2')
          .onClick(() => this.openSetup())
      }
      .width('100%').height(52).padding({ left: 10, right: 10 }).backgroundColor('#0E1116')

      // 主体：首次配置面板 / Web 控制台
      Stack({ alignContent: Alignment.Center }) {
        if (this.showSetup) {
          Column() {
            Text('连接 agent-gate 网关')
              .fontSize(22).fontWeight(FontWeight.Bold).fontColor('#F4F4F5')
            Text('输入网关根地址（推荐 HTTPS）。本应用只在本机保存这个地址，不上传任何数据。')
              .fontSize(13).fontColor('#9AA4B2').margin({ top: 8 }).textAlign(TextAlign.Center)
            TextInput({ placeholder: 'https://gate.example.com', text: this.inputUrl })
              .onChange((value: string) => { this.inputUrl = value; })
              .width(420).height(42)
              .backgroundColor('#171B22').fontColor('#E8ECF2').placeholderColor('#768191')
              .margin({ top: 18 })
            Button('连接并进入控制台')
              .fontSize(14).height(42).width(220)
              .backgroundColor('#4F46E5')
              .margin({ top: 16 })
              .onClick(() => { this.saveServer(); })
            Text('请先在服务器启动 agent-gate（npm run demo 或 docker compose）。')
              .fontSize(12).fontColor('#768191').margin({ top: 16 })
          }
          .width('100%').height('100%').justifyContent(FlexAlign.Center).padding({ left: 24, right: 24 })
        } else {
          Web({ src: this.targetUrl, controller: this.controller })
            .javaScriptAccess(true)
            .domStorageAccess(true)
            .fileAccess(false)
            .onPageBegin(() => {
              this.loading = true;
            })
            .onPageEnd(() => {
              this.loading = false;
              this.canBack = this.controller.accessBackward();
              this.canForward = this.controller.accessForward();
            })
            .onErrorReceive((event) => {
              if (event && event.request && event.request.isMainFrame()) {
                this.loading = false;
                this.errorText = '无法连接网关：' + event.error.getErrorInfo();
              }
            })
            .width('100%').height('100%')

          if (this.loading) {
            LoadingProgress().width(42).height(42).color('#818CF8')
          }

          if (this.errorText !== '') {
            Column() {
              Text('连接失败').fontSize(18).fontWeight(FontWeight.Bold).fontColor('#F4F4F5')
              Text(this.errorText)
                .fontSize(13).fontColor('#9AA4B2').margin({ top: 8 }).textAlign(TextAlign.Center)
              Row() {
                Button('重试')
                  .fontSize(13).height(36).backgroundColor('#4F46E5')
                  .margin({ right: 10 })
                  .onClick(() => this.reload())
                Button('修改服务器地址')
                  .fontSize(13).height(36).backgroundColor('#171B22').fontColor('#E8ECF2')
                  .onClick(() => this.openSetup())
              }.margin({ top: 16 })
            }
            .padding(24).backgroundColor('#12151B').borderRadius(14)
            .border({ width: 1, color: '#1F252E' })
          }
        }
      }
      .layoutWeight(1).width('100%').backgroundColor('#0B0D11')
    }
    .width('100%').height('100%').backgroundColor('#0B0D11')
  }
}
