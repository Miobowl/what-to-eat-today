import { describe, expect, it } from 'vitest'
import { matchExistingTags, parseShareText } from '../shareParser'

const xhsUrl = 'https://xhslink.cn/o/4b1eevSqDQp'
const dish = '烧烤味干煸孜然杏鲍菇'
const xhsShare = `${dish} 素菜天花板！ 这个杏鲍菇这样做... ${xhsUrl} 小伙伴复制一下，打开【小红书】就能看到内容。`
const douyinShare = '7.43 复制打开抖音，看看【阿婆私房菜的作品】酸汤肥牛卷 超下饭！# 家常菜 # 肥牛 https://v.douyin.com/iY8xYzA/ 05/18 o@K.jc :8pm'

describe('parseShareText', () => {
  it.each([
    ['真实小红书分享', xhsShare, dish, xhsUrl, 'xhs'],
    ['营销词前置', `素菜天花板！${dish} 这样做比肉还香 ${xhsUrl} 复制后打开【小红书】查看笔记！`, dish, xhsUrl, 'xhs'],
    ['旧版小红书分享', '49 【清蒸鲈鱼的做法 - 阿May厨房 | 小红书 - 你的生活指南】 😆 k9Lm2P 😆 http://xhslink.com/a/abc123，复制本条信息，打开【小红书】App查看精彩内容！', '清蒸鲈鱼', 'http://xhslink.com/a/abc123', 'xhs'],
    ['抖音分享', douyinShare, '酸汤肥牛卷', 'https://v.douyin.com/iY8xYzA/', 'douyin'],
    ['紧贴汉字的数字', '3分钟快手葱油拌面 懒人必学 https://v.douyin.com/iAbCdEf/', '3分钟快手葱油拌面', 'https://v.douyin.com/iAbCdEf/', 'douyin'],
    ['纯菜名', '外婆红烧肉', '外婆红烧肉', '', null]
  ])('%s', (_, input, title, url, platform) => {
    expect(parseShareText(input)).toMatchObject({ title, url, platform, isBareUrl: false })
  })

  it('纯裸链接保留首个 URL，跳过本地选词', () => {
    const expected = { url: xhsUrl, platform: 'xhs', title: '', candidates: [], hashtags: [], isBareUrl: true }
    expect(parseShareText(xhsUrl)).toEqual(expected)
    expect(parseShareText(` \u200B${xhsUrl}!)\r\nhttps://example.com/ `)).toEqual(expected)
  })

  it('候选短句保留原文且最多四个，去掉重复词、作者与口令', () => {
    expect(parseShareText(xhsShare).candidates).toEqual([dish, '素菜天花板', '这个杏鲍菇这样做'])
    expect(parseShareText(douyinShare).candidates).toEqual(['酸汤肥牛卷', '超下饭'])
    expect(parseShareText('这个好吃…《红烧肉》 红烧肉，第一句！第二句；第三句').candidates)
      .toEqual(['红烧肉', '这个好吃', '第一句', '第二句'])
  })

  it('提取话题、过滤通用词，片段为空时使用第一个有效话题', () => {
    expect(parseShareText(douyinShare).hashtags).toEqual(['肥牛'])
    expect(parseShareText('#家常菜 # 一人食 # 豌豆 #豌豆 #美食教程')).toMatchObject({
      title: '豌豆', candidates: ['豌豆'], hashtags: ['豌豆']
    })
    expect(parseShareText('汤的做法').title).toBe('汤的做法')
  })

  it.each([null, undefined, '', '  \r\n\uFEFF', '#美食', '菜'.repeat(25)])('空或无合适片段的输入 %s', input => {
    expect(parseShareText(input)).toMatchObject({ title: '', candidates: [], isBareUrl: false })
  })

  it.each([
    ['https://www.xiaohongshu.com/explore/123', 'xhs'],
    ['https://www.iesdouyin.com/share/', 'douyin'],
    ['https://douyin.com.example.org/path#part', 'other'],
    ['http://[invalid', null]
  ])('按真实主机名识别 %s', (url, platform) => {
    expect(parseShareText(url).platform).toBe(platform)
  })
})

describe('matchExistingTags', () => {
  const options = {
    types: ['菜', '素菜', '主菜', '汤'], cookingMethods: ['煸', '干煸', '蒸'],
    ingredients: ['杏鲍菇', '孜然', '牛肉', '豆腐', '大葱']
  }

  it('类型取原文最长匹配，做法只匹配菜名，食材只取菜名或有效话题中的前三个', () => {
    const raw = `${xhsShare} 蒸 #牛肉 #豆腐 大葱`
    expect(matchExistingTags(raw, dish, options)).toEqual({
      type: '素菜', cooking_method: '干煸', ingredients: ['杏鲍菇', '孜然', '牛肉']
    })
    expect(matchExistingTags('蒸 大葱 #美食', '嫩豆腐', options)).toEqual({
      type: '', cooking_method: '', ingredients: ['豆腐']
    })
  })

  it.each(['丝瓜汤', '鸡蛋羹'])('库中有汤时识别 %s', name => {
    expect(matchExistingTags('', name, options).type).toBe('汤')
    expect(matchExistingTags('', name, { ...options, types: [] }).type).toBe('')
  })
})
