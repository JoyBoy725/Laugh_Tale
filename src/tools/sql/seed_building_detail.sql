-- 建筑「详情」板块演示数据：按《建筑功能收集.docx》录入。
--
-- 覆盖四类建筑 + 一个单层建筑：
--   行政楼（4）      楼层 → 办公室 → 可办业务
--   校医院（7）      楼层 → 科室 / 窗口 → 就诊流程
--   第一食堂（1）    窗口 → 菜品 + 价格（和别的建筑不同：侧边栏是窗口而不是楼层）
--   实验仪器楼（3）  楼层 → 器材 → 预约方式 + 三档收费
--   师生服务中心    单层 → 服务窗口 → 业务（代码 B08；这栋楼不存在时该段自动跳过）
--
-- 重复执行安全：先按 building_id 清掉旧数据再灌（申请记录不含在内，它没有外键）。
--
-- ⚠ 食堂价格全部是演示数据：《建筑功能收集.docx》只写了窗口名和菜品名，没有价格。
--   正式价格要等实地调研后，由开发者在「建筑详情维护」页逐条改。
--
-- ⚠️【已脱敏】公开仓库版本：
--   本文件内容来自真实调研录入。涉及具体城市的机构名（校外医院、急救中心等）
--   已统一改成「校外三甲医院」「口腔专科医院」「当地急救」等通用表述 ——
--   否则会间接暴露是哪座城市、哪所学校。
--   其余的流程说明和价格数字保留作演示数据，**不对应任何真实机构的真实收费**。
--   部署自己的学校时，请用「建筑详情维护」页逐条替换成自己学校的内容。
DO $do$
DECLARE
    v_bid BIGINT;
    v_gid BIGINT;
    v_iid BIGINT;
    v_n  INTEGER;
BEGIN
    -- 清理演示数据（只清这五栋楼的详情分类，条目随分类 CASCADE 删除）
    DELETE FROM public.building_detail_group
     WHERE building_id IN (1, 3, 4, 7)
        OR (building_id = (SELECT id FROM public.building WHERE code = 'B08' AND school_id = 1));

    -- ══════════════ 行政楼（building 4）══════════════
    v_bid := 4;
    -- 常见问题分类：固定排第一（sort_order = -1），开发者不能删改
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '常见问题', 'faq', -1)
    ON CONFLICT (building_id) WHERE kind = 'faq' DO NOTHING;

    SELECT id INTO v_gid FROM public.building_detail_group WHERE building_id = v_bid AND kind = 'faq';
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '行政楼各办公室的上班时间是怎样的？',
        '工作日上班，午休时段不办公',
        '行政楼各办公室一般在工作日 8:30-11:30、14:30-17:30 办公，午休时段不办公。'
        || E'\n\n学期末和毕业季部分办公室（如教务、研究生院）会延长办公时间，具体以楼内公告为准。'
        || E'\n\n寒暑假期间大部分办公室只留值班人员，办理业务前建议先电话确认。',
        jsonb_build_array(
            jsonb_build_object('label', '上午', 'value', '8:30-11:30'),
            jsonb_build_object('label', '下午', 'value', '14:30-17:30'),
            jsonb_build_object('label', '周末', 'value', '一般不办公')
        ), 0);

    -- 一层
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '一层', 'normal', 1) RETURNING id INTO v_gid;

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '101 学工办',
        '学生日常事务、奖助学金、请假销假',
        '学工办负责学生日常事务管理，主要可办业务：'
        || E'\n\n1. 请假、销假手续\n2. 奖助学金、助学贷款材料提交\n3. 学生证补办、火车票优惠磁条充磁\n4. 校外住宿申请\n5. 违纪处分申诉受理',
        jsonb_build_array(
            jsonb_build_object('label', '房间号', 'value', '101'),
            jsonb_build_object('label', '主要业务', 'value', '学生事务、奖助学金'),
            jsonb_build_object('label', '办公时间', 'value', '工作日 8:30-11:30 / 14:30-17:30')
        ), 0);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '102 党建办公室',
        '党组织关系转接、党员发展材料',
        '党建办公室负责党组织建设和党员管理，主要可办业务：'
        || E'\n\n1. 党组织关系转接（转入 / 转出）\n2. 入党积极分子、发展对象材料审核\n3. 预备党员转正手续\n4. 党员档案查阅',
        jsonb_build_array(
            jsonb_build_object('label', '房间号', 'value', '102'),
            jsonb_build_object('label', '主要业务', 'value', '党组织关系、党员发展'),
            jsonb_build_object('label', '办公时间', 'value', '工作日 8:30-11:30 / 14:30-17:30')
        ), 1);

    -- 二层
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '二层', 'normal', 2) RETURNING id INTO v_gid;

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '201 研究生院',
        '研究生招生、学籍、学位与导师事务',
        '研究生院负责研究生全流程事务，主要可办业务：'
        || E'\n\n1. 研究生招生咨询与报名材料\n2. 学籍注册、休学、复学\n3. 学位论文送审与答辩安排\n4. 学位授予、学历学位证明\n5. 导师双向选择与变更申请',
        jsonb_build_array(
            jsonb_build_object('label', '房间号', 'value', '201'),
            jsonb_build_object('label', '主要业务', 'value', '招生、学籍、学位'),
            jsonb_build_object('label', '办公时间', 'value', '工作日 8:30-11:30 / 14:30-17:30')
        ), 0);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '202 教务处',
        '选课、成绩、学分与毕业审核',
        '教务处负责本科教学运行管理，主要可办业务：'
        || E'\n\n1. 选课、补选、退课\n2. 成绩查询与成绩单打印\n3. 学分认定、免修申请\n4. 转专业、辅修申请\n5. 毕业资格审核、毕业证书发放',
        jsonb_build_array(
            jsonb_build_object('label', '房间号', 'value', '202'),
            jsonb_build_object('label', '主要业务', 'value', '选课、成绩、学分'),
            jsonb_build_object('label', '办公时间', 'value', '工作日 8:30-11:30 / 14:30-17:30')
        ), 1);

    -- 三层
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '三层', 'normal', 3) RETURNING id INTO v_gid;

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '301 财务处',
        '报销、缴费、发票与助研津贴',
        '财务处负责全校经费收支，主要可办业务：'
        || E'\n\n1. 差旅费、日常办公经费报销\n2. 学费、住宿费缴纳与退费\n3. 发票开具与查验\n4. 助研、助教津贴发放\n5. 科研经费到账查询',
        jsonb_build_array(
            jsonb_build_object('label', '房间号', 'value', '301'),
            jsonb_build_object('label', '主要业务', 'value', '报销、缴费、发票'),
            jsonb_build_object('label', '办公时间', 'value', '工作日 8:30-11:30 / 14:30-17:30')
        ), 0);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '302 党委盖章处',
        '校长签字章、学校公章用印',
        '负责学校公章与校长签字章的用印审批，主要可办业务：'
        || E'\n\n1. 各类证明材料加盖学校公章\n2. 校长签字章用印\n3. 法人身份证复印件、学校资质证明申领\n4. 科技项目申报材料用印',
        jsonb_build_array(
            jsonb_build_object('label', '房间号', 'value', '302'),
            jsonb_build_object('label', '主要业务', 'value', '公章、签字章用印'),
            jsonb_build_object('label', '前置要求', 'value', '一般需提前在线上申请')
        ), 1);

    -- ══════════════ 校医院（building 7）══════════════
    v_bid := 7;
    -- 常见问题分类：固定排第一（sort_order = -1），开发者不能删改
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '常见问题', 'faq', -1)
    ON CONFLICT (building_id) WHERE kind = 'faq' DO NOTHING;

    SELECT id INTO v_gid FROM public.building_detail_group WHERE building_id = v_bid AND kind = 'faq';
    -- 文档里的 10 条校医院问答
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES
    (v_gid, v_bid, '校医院的开门时间是怎样的？周末和节假日开门吗？',
        '急诊 24 小时开放，普通科室周末上午上班',
        '急诊全天 24 小时开放，随时可以去。'
        || E'\n\n普通科室周末上午大部分科室工作，下午通常只有内科、急诊等科室。'
        || E'\n\n节假日工作时间可能有变动，建议在上午 8:30-11:30、下午 3:00-5:00 期间前往，一般都有医生值班。',
        '[]'::jsonb, 0),
    (v_gid, v_bid, '听说可以低价采耳，是真的吗？是什么流程？',
        '没有专门采耳项目，但耳鼻喉科取耵聍很便宜',
        '校医院耳鼻喉科并没有专门的低价采耳项目，但是会有耳鼻喉科取耵聍（一般自己掏耳朵很难完成），价格确实很优惠！'
        || E'\n\n具体流程是挂号然后到科室去跟医生说就可以。',
        '[]'::jsonb, 1),
    (v_gid, v_bid, '如果校医院看不了，需要去校外医院，该怎么办？能报销吗？',
        '必须先开转诊单，否则无法报销',
        '当然可以，但一定要走对流程！'
        || E'\n\n1. 开转诊单（最关键一步）：必须先到校医院相应科室，让医生评估后开具【转诊单】。没有这张单子，后续无法报销。'
        || E'\n2. 校外就诊：凭转诊单到对应的校外医院（当地三甲医院等）正常就诊，先自行垫付所有费用。'
        || E'\n3. 返校报销：保留好发票、费用清单、转诊单等材料，回校后到校医院办理报销手续。',
        jsonb_build_array(
            jsonb_build_object('label', '关键前提', 'value', '必须先开转诊单'),
            jsonb_build_object('label', '报销地点', 'value', '校医院')
        ), 2),
    (v_gid, v_bid, '学生一折是真的吗？主要包含什么项目？在学平险里吗？',
        '校内药品、检查、治疗基本一折，不在学平险内',
        '凭校园卡或身份证挂号，在校医院内可以完成的部分项目，包括药品、各项检查、治疗等，基本都享受一折优惠。'
        || E'\n\n验血和部分其他项目除外，但价格也非常优惠；医疗器械等可能需要自费。'
        || E'\n\n不被包含在学平险里面，只有本校学生可以享受。',
        jsonb_build_array(
            jsonb_build_object('label', '凭证', 'value', '校园卡或身份证'),
            jsonb_build_object('label', '不在学平险内', 'value', '是')
        ), 3),
    (v_gid, v_bid, '可以低价拔智齿吗？有多低？',
        '简单智齿性价比极高，但需提前预约',
        '校医院真的可以低价拔智齿！简单的智齿可以考虑在校医院拔，性价比极高。'
        || E'\n\n对于复杂的阻生齿，或对风险比较担心的同学，也可以选择直接去校外三甲医院或口腔专科医院。'
        || E'\n\n具体价格每个人都不一样，需要先拍片子鉴定：有人四颗全部拔完只需要 200 元，也有人需要 600 元，但综合来说真的很便宜。'
        || E'\n\n注意事项：需要提前找医生预约，并不是一周中所有时间都可以拔牙；发炎时不能拔；拔牙当天必须吃早饭；拔完后买个冰袋冷敷；咬住棉球半小时后吐掉，不要吐口水。',
        jsonb_build_array(
            jsonb_build_object('label', '价格区间', 'value', '四颗约 200-600 元'),
            jsonb_build_object('label', '是否需预约', 'value', '需要提前找医生预约')
        ), 4),
    (v_gid, v_bid, '中医科水平高吗？可以代煎吗？',
        '可以代煎，额外加 5 元一副',
        '校医院开药的方式有很多种，可以代煎，但是需要额外加 5 元一副，并且需要自己保存代煎的中药。'
        || E'\n\n不方便的话，也可以直接和医生说可以开复方丸 / 冲剂。'
        || E'\n\n也可以找中医科问问其他项目（比如减肥），会有对应的疗法推荐。除了开药之外也可以开正骨针灸、拔罐，价格也非常优惠。',
        jsonb_build_array(
            jsonb_build_object('label', '代煎加价', 'value', '5 元 / 副'),
            jsonb_build_object('label', '其他项目', 'value', '正骨针灸、拔罐')
        ), 5),
    (v_gid, v_bid, '买药一折，但不知道在哪里买药怎么办？',
        '挂对应科室的号，跟医生说需要什么',
        '很简单！可以挂对应科室的号，然后跟医生说你需要什么就好啦。'
        || E'\n\n但是注意，并不是所有的药校医院都有。',
        '[]'::jsonb, 6),
    (v_gid, v_bid, '可以打九价 HPV 疫苗吗？是什么价格？',
        '可以，每针服务费 20 元 + 疫苗费 1305 元',
        '可以的！每一针价格是服务费 20 元 + 疫苗费 1305 元。'
        || E'\n\n注意不要喝酒；如果在前一周内发过烧，不要去打针。',
        jsonb_build_array(
            jsonb_build_object('label', '服务费', 'value', '20 元 / 针'),
            jsonb_build_object('label', '疫苗费', 'value', '1305 元 / 针')
        ), 7),
    (v_gid, v_bid, '校医院有自己的救护车吗？是什么价格？',
        '有，出车费 120 元，不含上楼担架',
        '有的！救护车出车费是 120 元，没有上楼担架人员。'
        || E'\n\n如果有上楼担架需要的话，需要另叫当地急救。',
        jsonb_build_array(
            jsonb_build_object('label', '出车费', 'value', '120 元'),
            jsonb_build_object('label', '上楼担架', 'value', '需另叫当地急救')
        ), 8),
    (v_gid, v_bid, '想去查过敏源 / 切痣，靠谱吗？流程是怎样的？',
        '性价比高，查过敏源折后约 52.5 元',
        '这两个项目在校医院做性价比超高，体验普遍不错。'
        || E'\n\n查过敏源：挂皮肤科（挂不上可挂内科）→ 开单缴费 → 一楼检验科抽血 → 等待结果。'
        || E'\n\n折后总共约 52.5 元，包含 14 项常见过敏源和 IgE 检测。'
        || E'\n\n抽血时记得握拳，按压棉签时不要移动，防止淤青。',
        jsonb_build_array(
            jsonb_build_object('label', '查过敏源费用', 'value', '折后约 52.5 元'),
            jsonb_build_object('label', '抽血地点', 'value', '一楼检验科')
        ), 9);

    -- 一层：窗口与分诊
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '一层', 'normal', 1) RETURNING id INTO v_gid;

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '挂号缴费窗口',
        '自助机或人工窗口挂号，校园卡可直接缴费',
        '首先在门口自助机（或人工窗口）挂号，可凭身份证或校园卡进行挂号，校园卡可直接缴费。'
        || E'\n\n就诊接诊流程：'
        || E'\n· 初诊患者：去分诊台分诊，在等候区等待叫号'
        || E'\n· 复诊患者：按约定时间找预约医生就诊'
        || E'\n· 开药患者：找分诊台工作人员指引开药'
        || E'\n· 洁牙患者：已预约者按约定时间前往 6 诊室就诊，未预约者前往分诊台预约登记',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '一层门口'),
            jsonb_build_object('label', '凭证', 'value', '身份证或校园卡'),
            jsonb_build_object('label', '缴费方式', 'value', '校园卡可直接缴费')
        ), 0);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '分诊台',
        '初诊分诊、开药指引、洁牙预约登记',
        '分诊台负责就诊引导，主要可办业务：'
        || E'\n\n1. 初诊患者分诊、叫号等候引导\n2. 开药患者指引\n3. 洁牙预约登记（未预约者在此登记）\n4. 就诊流程咨询',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '一层'),
            jsonb_build_object('label', '主要业务', 'value', '分诊、指引、预约登记')
        ), 1);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '检验科',
        '抽血化验、过敏源检测',
        '检验科负责各类化验检查。查过敏源的抽血在一楼检验科进行。'
        || E'\n\n抽血时记得握拳，按压棉签时不要移动，防止淤青。',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '一层'),
            jsonb_build_object('label', '主要业务', 'value', '抽血化验、过敏源检测')
        ), 2);

    -- 二层：门诊科室
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '二层', 'normal', 2) RETURNING id INTO v_gid;

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '内科 / 全科（慢病）',
        '常见病、慢性病诊疗与开药',
        '内科与全科（慢病）负责常见病和慢性病的诊疗。'
        || E'\n\n查过敏源时如果皮肤科挂不上，也可以挂内科。'
        || E'\n\n开药患者可在此开具所需药品，但并非所有药品校医院都有。',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '二层'),
            jsonb_build_object('label', '主要业务', 'value', '常见病、慢病诊疗开药')
        ), 0);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '中医科',
        '中药代煎、正骨针灸、拔罐',
        '中医科可开中药并代煎（额外加 5 元一副，需自己保存代煎的中药），也可以开复方丸 / 冲剂。'
        || E'\n\n除开药外还可以做正骨针灸、拔罐，价格非常优惠。'
        || E'\n\n也可以咨询其他项目（比如减肥），会有对应的疗法推荐。',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '二层'),
            jsonb_build_object('label', '代煎加价', 'value', '5 元 / 副'),
            jsonb_build_object('label', '其他项目', 'value', '正骨针灸、拔罐')
        ), 1);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '口腔科',
        '拔智齿、洁牙（6 诊室）',
        '口腔科可拔智齿、洁牙。'
        || E'\n\n洁牙：已预约者按约定时间前往 6 诊室就诊，未预约者前往分诊台预约登记。'
        || E'\n\n拔智齿需要提前找医生预约，并不是一周中所有时间都可以拔牙。发炎时不能拔；拔牙当天必须吃早饭；拔完后冷敷；咬住棉球半小时后吐掉，不要吐口水。',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '二层'),
            jsonb_build_object('label', '洁牙诊室', 'value', '6 诊室'),
            jsonb_build_object('label', '拔牙需预约', 'value', '是')
        ), 2);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '耳鼻喉科',
        '取耵聍、耳鼻喉常见病',
        '耳鼻喉科可处理耳鼻喉常见病，并可取耵聍（一般自己掏耳朵很难完成），价格很优惠。'
        || E'\n\n注意：并没有专门的低价采耳项目，流程是挂号后到科室跟医生说即可。',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '二层'),
            jsonb_build_object('label', '特色项目', 'value', '取耵聍')
        ), 3);

    -- 三层：专科与保健
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '三层', 'normal', 3) RETURNING id INTO v_gid;

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '体检中心（保健科）',
        '体检、疫苗接种',
        '保健科（体检中心）负责体检与疫苗接种。'
        || E'\n\n九价 HPV 疫苗可在此接种：每针服务费 20 元 + 疫苗费 1305 元。'
        || E'\n\n注意不要喝酒；如果在前一周内发过烧，不要去打针。',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '三层'),
            jsonb_build_object('label', '主要业务', 'value', '体检、疫苗接种'),
            jsonb_build_object('label', '九价疫苗', 'value', '服务费 20 元 + 疫苗费 1305 元 / 针')
        ), 0);

    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '其他门诊科室',
        '外科、儿科、妇产科、皮肤科等',
        '校医院还设有以下科室：'
        || E'\n\n外科、儿科、妇产科、消化专科、心理咨询门诊、皮肤科、免疫接种门诊、康复科、内科（专科）、公卫科、药学咨询门诊等。'
        || E'\n\n查过敏源挂皮肤科（挂不上可挂内科）；切痣也在皮肤科做，性价比很高。',
        jsonb_build_array(
            jsonb_build_object('label', '位置', 'value', '三层及各楼层'),
            jsonb_build_object('label', '皮肤科可做', 'value', '查过敏源、切痣')
        ), 1);

    -- ══════════════ 第一食堂（building 1）══════════════
    -- 食堂和别的建筑不一样：侧边栏是「窗口」而不是楼层，右侧每道菜一条、带价格。
    --
    -- ⚠ 价格全部是演示数据：《建筑功能收集.docx》的食堂段只写了窗口名和菜品名，没有价格。
    --   正式价格要等实地调研后，由开发者在「建筑详情维护」页逐条改。
    --   菜品名以文档为准；用户点名要的三鲜饺子 / 芹菜饺子 / 猪肉香菇饺子放在饺子窗口下。
    v_bid := 1;
    -- 常见问题分类：固定排第一（sort_order = -1），开发者不能删改
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '常见问题', 'faq', -1)
    ON CONFLICT (building_id) WHERE kind = 'faq' DO NOTHING;

    SELECT id INTO v_gid FROM public.building_detail_group WHERE building_id = v_bid AND kind = 'faq';
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES
    (v_gid, v_bid, '一楼和二楼有什么区别？',
        '一楼当窗结算，二楼流动式选餐后统一结账',
        '一楼是固定窗口点餐，当窗结算。'
        || E'\n\n二楼是流动式窗口：先拿餐盘，随队伍从头到尾依次浏览各窗口，'
        || '甜点 → 粥 → 小盘荤菜 → 不同价位各类炒菜 → 便宜小菜 → 汤，选中放置餐盘，'
        || '完成选择后到指定区域结账。'
        || E'\n\n二楼还有教师自助餐区，凭教师职工卡刷卡进入就餐。',
        jsonb_build_array(
            jsonb_build_object('label', '一楼结算', 'value', '当窗结算'),
            jsonb_build_object('label', '二楼结算', 'value', '选完到指定区域结账'),
            jsonb_build_object('label', '教师自助餐', 'value', '二楼，凭教师职工卡')
        ), 0),
    (v_gid, v_bid, '食堂支持哪些支付方式？',
        '一楼当窗结算，校园卡或扫码',
        '一楼各窗口当窗结算，二楼选完餐后到指定区域统一结账。'
        || E'\n\n教师自助餐区需凭教师职工卡刷卡进入。',
        '[]'::jsonb, 1);

    -- 小火锅窗口
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '小火锅窗口', 'normal', 1, '一楼 · 当窗结算') RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order, price)
    VALUES
    (v_gid, v_bid, '铁板鱼',
        '窗口招牌，现煎鱼片配豆芽藕片',
        '小火锅窗口的招牌菜。鱼片现煎后浇上酱汁，底下垫豆芽和藕片。'
        || E'\n\n分量偏足，两个人点一份也够。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '微辣'),
            jsonb_build_object('label', '分量', 'value', '较大，可两人分')
        ), 0, 26.00),
    (v_gid, v_bid, '番茄肥牛小火锅',
        '番茄汤底，肥牛加时蔬',
        '番茄汤底的小火锅，肥牛片配时令蔬菜。汤底偏酸甜，不吃辣也能点。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '不辣'),
            jsonb_build_object('label', '分量', 'value', '一人份')
        ), 1, 22.00),
    (v_gid, v_bid, '麻辣牛肉小火锅',
        '麻辣汤底，牛肉配豆皮',
        '麻辣汤底的小火锅，牛肉片配豆皮、豆芽。辣味比较足，怕辣慎点。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '较辣'),
            jsonb_build_object('label', '分量', 'value', '一人份')
        ), 2, 24.00),
    (v_gid, v_bid, '菌菇三鲜小火锅',
        '菌菇清汤底，素菜为主',
        '菌菇清汤底的小火锅，以菌菇和时蔬为主，适合想吃清淡的时候。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '不辣'),
            jsonb_build_object('label', '分量', 'value', '一人份')
        ), 3, 20.00);

    -- 面食窗口
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '面食窗口', 'normal', 2, '一楼 · 当窗结算') RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order, price)
    VALUES
    (v_gid, v_bid, '重庆小面',
        '麻辣红油汤底，可加煎蛋',
        '窗口主打的面。红油汤底麻辣够味，面条劲道。'
        || E'\n\n可以另加煎蛋，加蛋另算钱。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '麻辣'),
            jsonb_build_object('label', '可加料', 'value', '煎蛋')
        ), 0, 10.00),
    (v_gid, v_bid, '牛肉面',
        '红烧牛肉块，汤头浓',
        '红烧牛肉块配汤面，牛肉给得比较实在，汤头偏咸香。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '不辣'),
            jsonb_build_object('label', '分量', 'value', '一人份')
        ), 1, 15.00),
    (v_gid, v_bid, '炸酱面',
        '肉末炸酱，配黄瓜丝',
        '肉末炸酱拌面，配黄瓜丝和豆芽。酱味偏重，拌开吃。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '不辣'),
            jsonb_build_object('label', '吃法', 'value', '拌面')
        ), 2, 11.00),
    (v_gid, v_bid, '葱油拌面',
        '葱油拌制，清淡不辣',
        '葱油拌面，葱香明显，整体清淡。适合不想吃汤面的时候。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '不辣'),
            jsonb_build_object('label', '吃法', 'value', '拌面')
        ), 3, 9.00),
    (v_gid, v_bid, '阳春面',
        '清汤挂面，便宜管饱',
        '最便宜的一档清汤面，汤清味淡，饭点排队时出餐快。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '不辣'),
            jsonb_build_object('label', '出餐', 'value', '快')
        ), 4, 8.00);

    -- 饺子窗口
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '饺子窗口', 'normal', 3, '一楼 · 当窗结算') RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order, price)
    VALUES
    (v_gid, v_bid, '三鲜饺子',
        '虾仁猪肉韭菜馅，鲜味足',
        '虾仁、猪肉加韭菜的三鲜馅，是窗口里卖得最好的一档。'
        || E'\n\n现包现下，饭点要排队。',
        jsonb_build_array(
            jsonb_build_object('label', '馅料', 'value', '虾仁、猪肉、韭菜'),
            jsonb_build_object('label', '出餐', 'value', '现包现下，饭点需排队')
        ), 0, 12.00),
    (v_gid, v_bid, '芹菜饺子',
        '芹菜猪肉馅，清爽不腻',
        '芹菜配猪肉的馅，芹菜的清香压住了肉的油腻。',
        jsonb_build_array(
            jsonb_build_object('label', '馅料', 'value', '芹菜、猪肉')
        ), 1, 10.00),
    (v_gid, v_bid, '猪肉香菇饺子',
        '猪肉香菇馅，香味浓',
        '猪肉加香菇的馅，香菇味比较重，喜欢菌菇味的可以点。',
        jsonb_build_array(
            jsonb_build_object('label', '馅料', 'value', '猪肉、香菇')
        ), 2, 12.00),
    (v_gid, v_bid, '白菜猪肉饺子',
        '经典家常馅，便宜实在',
        '最经典的白菜猪肉馅，价格也最便宜。',
        jsonb_build_array(
            jsonb_build_object('label', '馅料', 'value', '白菜、猪肉')
        ), 3, 10.00),
    (v_gid, v_bid, '玉米饺子',
        '玉米猪肉馅，带一点甜',
        '玉米加猪肉的馅，玉米带甜味，口感偏清爽。',
        jsonb_build_array(
            jsonb_build_object('label', '馅料', 'value', '玉米、猪肉')
        ), 4, 11.00),
    (v_gid, v_bid, '鲜肉馄饨',
        '汤馄饨，皮薄馅足',
        '鲜肉馄饨配清汤，皮薄馅足，和饺子是一个窗口出的。',
        jsonb_build_array(
            jsonb_build_object('label', '馅料', 'value', '鲜肉'),
            jsonb_build_object('label', '吃法', 'value', '汤馄饨')
        ), 5, 9.00);

    -- 粥食窗口
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '粥食窗口', 'normal', 4, '一楼 · 当窗结算') RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order, price)
    VALUES
    (v_gid, v_bid, '皮蛋瘦肉粥',
        '咸香浓稠，窗口招牌',
        '粥食窗口的招牌，粥底浓稠，皮蛋和瘦肉给得不少。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '咸香')
        ), 0, 6.00),
    (v_gid, v_bid, '肠粉',
        '广式肠粉，浇酱汁',
        '现蒸的肠粉，出锅后浇酱汁。分量不大，适合配粥一起吃。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '咸鲜'),
            jsonb_build_object('label', '出餐', 'value', '现蒸')
        ), 1, 8.00),
    (v_gid, v_bid, '南瓜粥',
        '甜味南瓜粥，稠一点',
        '南瓜熬的甜粥，稠度比白粥高。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '甜')
        ), 2, 4.00),
    (v_gid, v_bid, '小米粥',
        '养胃小米粥，清淡',
        '小米熬的清粥，口味清淡，胃不舒服的时候适合。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '清淡')
        ), 3, 3.50),
    (v_gid, v_bid, '白粥',
        '最便宜的一档，配小菜',
        '最便宜的一档白粥，一般配小菜或者咸菜吃。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '清淡')
        ), 4, 3.00);

    -- 小炒菜窗口
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '小炒菜窗口', 'normal', 5, '一楼 · 当窗结算') RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order, price)
    VALUES
    (v_gid, v_bid, '蒸蛋',
        '嫩滑水蒸蛋，便宜下饭',
        '水蒸蛋，蒸得嫩滑，浇一点酱油。便宜又下饭。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '不辣'),
            jsonb_build_object('label', '分量', 'value', '小份')
        ), 0, 6.00),
    (v_gid, v_bid, '爆炒猪腰',
        '猛火快炒，脆嫩不腥',
        '窗口的招牌荤菜。猛火快炒，腰片脆嫩，处理得不腥。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '中辣'),
            jsonb_build_object('label', '分量', 'value', '一人份')
        ), 1, 18.00),
    (v_gid, v_bid, '青椒肉丝',
        '经典下饭菜，出餐快',
        '青椒炒肉丝，最经典的下饭菜，出餐快。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '微辣'),
            jsonb_build_object('label', '出餐', 'value', '快')
        ), 2, 12.00),
    (v_gid, v_bid, '干煸四季豆',
        '干香微辣，越嚼越香',
        '四季豆干煸到表皮起皱，干香微辣。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '微辣')
        ), 3, 10.00),
    (v_gid, v_bid, '番茄炒蛋',
        '酸甜开胃，不辣',
        '番茄炒蛋，酸甜口，不吃辣也能点。',
        jsonb_build_array(
            jsonb_build_object('label', '辣度', 'value', '不辣')
        ), 4, 8.00);

    -- 套餐窗口
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '套餐窗口', 'normal', 6, '一楼 · 当窗结算 · 盖饭可双拼') RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order, price)
    VALUES
    (v_gid, v_bid, '北京烤鸭盖饭',
        '烤鸭片配米饭，窗口招牌',
        '北京烤鸭盖饭，烤鸭片铺在米饭上，配黄瓜丝和甜面酱。',
        jsonb_build_array(
            jsonb_build_object('label', '可双拼', 'value', '是'),
            jsonb_build_object('label', '分量', 'value', '一人份')
        ), 0, 16.00),
    (v_gid, v_bid, '红烧牛肉盖饭',
        '红烧牛肉块，配青菜',
        '红烧牛肉块配米饭和青菜，牛肉炖得比较烂。',
        jsonb_build_array(
            jsonb_build_object('label', '可双拼', 'value', '是')
        ), 1, 15.00),
    (v_gid, v_bid, '白切鸡盖饭',
        '白切鸡配青菜，清淡',
        '白切鸡盖饭，鸡肉嫩，配青菜，整体清淡。',
        jsonb_build_array(
            jsonb_build_object('label', '可双拼', 'value', '是')
        ), 2, 14.00),
    (v_gid, v_bid, '咖喱鸡排盖饭',
        '咖喱鸡排，酱汁多',
        '炸鸡排浇咖喱汁，咖喱味比较足，酱汁可以拌饭。',
        jsonb_build_array(
            jsonb_build_object('label', '可双拼', 'value', '是')
        ), 3, 14.00),
    (v_gid, v_bid, '双拼盖饭',
        '两种盖饭各半份',
        '在窗口任选两种盖饭，各取半份拼成一盘。'
        || E'\n\n双拼按两种里较贵的那份计价再加一点，想多尝两种的时候点这个。',
        jsonb_build_array(
            jsonb_build_object('label', '选法', 'value', '任选两种盖饭各半份')
        ), 4, 18.00);

    -- 馒头包子窗口
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '馒头包子窗口', 'normal', 7, '一楼 · 当窗结算') RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order, price)
    VALUES
    (v_gid, v_bid, '白面馒头',
        '最便宜的饱腹选择',
        '白面馒头，一个就能顶半顿饭。早上和晚上都有。',
        jsonb_build_array(
            jsonb_build_object('label', '供应时段', 'value', '早、晚')
        ), 0, 1.00),
    (v_gid, v_bid, '粗粮馒头',
        '杂粮口感，比白馒头贵一点',
        '加了杂粮的馒头，口感比白馒头粗糙一些，但更顶饱。',
        jsonb_build_array(
            jsonb_build_object('label', '供应时段', 'value', '早、晚')
        ), 1, 1.50),
    (v_gid, v_bid, '豆沙包',
        '甜豆沙馅，早饭常点',
        '豆沙馅的包子，甜口，早饭时段卖得很快。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '甜'),
            jsonb_build_object('label', '供应时段', 'value', '早、晚')
        ), 2, 2.00),
    (v_gid, v_bid, '鲜肉包',
        '肉馅足，咸鲜口',
        '鲜肉馅的包子，肉馅给得比较足，咸鲜口。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '咸鲜'),
            jsonb_build_object('label', '供应时段', 'value', '早、晚')
        ), 3, 2.50),
    (v_gid, v_bid, '红枣糕',
        '红枣香气，松软',
        '红枣做的糕点，松软带枣香，当零食也行。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '甜')
        ), 4, 3.00),
    (v_gid, v_bid, '桂花糕',
        '桂花清香，甜而不腻',
        '桂花糕，有明显的桂花香气，甜度不高。',
        jsonb_build_array(
            jsonb_build_object('label', '口味', 'value', '甜')
        ), 5, 3.00);

    -- 二楼流动窗口
    -- 二楼是流动式选餐，文档里只写了动线和品类，没有具体菜名，所以这里按品类列，价格是参考价。
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '二楼流动窗口', 'normal', 8,
        '二楼 · 先拿餐盘依次浏览各窗口，选完到指定区域结账 · 价格为参考价，随窗口浮动')
    RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order, price)
    VALUES
    (v_gid, v_bid, '甜点',
        '动线第一站，餐盘起点',
        '二楼动线的第一站。甜点区在队伍最前面，拿餐盘后先经过这里。'
        || E'\n\n价格按当天供应的品种浮动。',
        jsonb_build_array(
            jsonb_build_object('label', '动线位置', 'value', '第 1 站')
        ), 0, 5.00),
    (v_gid, v_bid, '粥品',
        '动线第二站，种类多',
        '紧跟甜点之后是粥品区，种类比一楼粥食窗口更多。',
        jsonb_build_array(
            jsonb_build_object('label', '动线位置', 'value', '第 2 站')
        ), 1, 3.00),
    (v_gid, v_bid, '小盘荤菜',
        '动线第三站，按盘计价',
        '小盘装的荤菜，按盘计价。分量比一楼小炒菜小，方便多拿几样。',
        jsonb_build_array(
            jsonb_build_object('label', '动线位置', 'value', '第 3 站'),
            jsonb_build_object('label', '计价', 'value', '按盘')
        ), 2, 12.00),
    (v_gid, v_bid, '各类炒菜',
        '动线第四站，不同价位分开摆',
        '不同价位的炒菜分开摆放，选的时候看一眼标价。'
        || E'\n\n这一站是二楼最长的队伍。',
        jsonb_build_array(
            jsonb_build_object('label', '动线位置', 'value', '第 4 站'),
            jsonb_build_object('label', '计价', 'value', '不同价位分档')
        ), 3, 10.00),
    (v_gid, v_bid, '便宜小菜',
        '动线第五站，几块钱一碟',
        '几块钱一碟的小菜，凑一餐的时候拿一两个。',
        jsonb_build_array(
            jsonb_build_object('label', '动线位置', 'value', '第 5 站')
        ), 4, 4.00),
    (v_gid, v_bid, '汤品',
        '动线终点，选完去结账',
        '动线最后一站是汤。选完汤就可以端着餐盘去指定区域结账。',
        jsonb_build_array(
            jsonb_build_object('label', '动线位置', 'value', '第 6 站（终点）')
        ), 5, 2.00);

    -- 教师自助餐区
    -- 不是菜品窗口，是一个独立就餐区，所以没有价格可标。
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order, note)
    VALUES (v_bid, '教师自助餐区', 'normal', 9, '二楼 · 凭教师职工卡刷卡进入') RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES (v_gid, v_bid, '教师自助餐',
        '凭教师职工卡刷卡进入',
        '二楼设有教师自助餐区，凭教师职工卡刷卡进入就餐。'
        || E'\n\n学生卡进不去，想吃自助餐的同学不要走错。',
        jsonb_build_array(
            jsonb_build_object('label', '进入凭证', 'value', '教师职工卡'),
            jsonb_build_object('label', '学生卡可否进入', 'value', '不可以')
        ), 0);

    -- ══════════════ 实验仪器楼（building 3）══════════════
    v_bid := 3;
    -- 常见问题分类：固定排第一（sort_order = -1），开发者不能删改
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '常见问题', 'faq', -1)
    ON CONFLICT (building_id) WHERE kind = 'faq' DO NOTHING;

    SELECT id INTO v_gid FROM public.building_detail_group WHERE building_id = v_bid AND kind = 'faq';
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES
    (v_gid, v_bid, '怎么预约实验仪器？',
        'QQ 群或设备共享预约系统，两种方式',
        '国家集成电路产教融合创新平台的仪器对外开放，有两种预约方式：'
        || E'\n\n方式一：QQ 群 705709681（国家集成电路产教融合创新平台对外开放群）'
        || E'\n\n方式二：设备共享预约系统'
        || E'\nhttp://wn-wnlo.hust.edu.cn/industry_education/'
        || E'\n\n收费标准分三档：本单位、校内、校外，按小时计费。',
        jsonb_build_array(
            jsonb_build_object('label', 'QQ 群', 'value', '705709681'),
            jsonb_build_object('label', '预约系统', 'value', 'http://wn-wnlo.hust.edu.cn/industry_education/'),
            jsonb_build_object('label', '计费方式', 'value', '按小时，三档（本单位 / 校内 / 校外）')
        ), 0),
    (v_gid, v_bid, '完整的仪器清单在哪里看？',
        '楼内只列部分，完整清单可向平台索取',
        '本板块只列出部分可预约仪器。'
        || E'\n\n如需完整清单，可以联系平台获取 PDF 清单。',
        '[]'::jsonb, 1);

    -- 一层
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '一层', 'normal', 1) RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES
    (v_gid, v_bid, '磁光克尔显微镜', '磁畴成像与磁学测量', '磁光克尔显微镜，用于磁畴成像与磁学性质测量。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '120 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '210 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '400 元/小时')
        ), 0),
    (v_gid, v_bid, '离子减薄仪', 'TEM 样品制备', '离子减薄仪，用于透射电镜样品制备。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '175 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '350 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '550 元/小时')
        ), 1),
    (v_gid, v_bid, '金相显微镜', '金相组织观察', '金相显微镜，用于金属材料金相组织观察。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '113 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '141 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '211 元/小时')
        ), 2);

    -- 二层
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '二层', 'normal', 2) RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES
    (v_gid, v_bid, '光束指向稳定系统', '光束指向稳定控制', '光束指向稳定系统，用于光束指向的稳定控制。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '300 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '354 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '457 元/小时')
        ), 0),
    (v_gid, v_bid, '重力梯度仪真空系统', '重力梯度测量真空环境', '重力梯度仪真空系统，提供重力梯度测量所需的真空环境。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '189 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '189 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '244 元/小时')
        ), 1),
    (v_gid, v_bid, '高真空探针台', '器件电学性能测试', '高真空探针台，用于器件电学性能测试。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '174 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '218 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '327 元/小时')
        ), 2),
    (v_gid, v_bid, '超声波铝键合机', '引线键合', '超声波铝键合机，用于芯片引线键合。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '209 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '209 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '269 元/小时')
        ), 3);

    -- 三层
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '三层', 'normal', 3) RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES
    (v_gid, v_bid, '晶圆键合机', '晶圆级键合', '晶圆键合机，用于晶圆级键合工艺。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '736 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '920 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '1379 元/小时')
        ), 0),
    (v_gid, v_bid, '激光共聚焦显微镜', '三维荧光成像', '激光共聚焦显微镜，用于三维荧光成像。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '284 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '354 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '532 元/小时')
        ), 1),
    (v_gid, v_bid, '三维光学轮廓仪', '表面形貌测量', '三维光学轮廓仪，用于表面形貌与粗糙度测量。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '290 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '362 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '543 元/小时')
        ), 2),
    (v_gid, v_bid, '真空气相沉积系统', '薄膜沉积', '真空气相沉积系统，用于薄膜沉积工艺。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '141 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '176 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '264 元/小时')
        ), 3);

    -- 四层
    INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
    VALUES (v_bid, '四层', 'normal', 4) RETURNING id INTO v_gid;
    INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
    VALUES
    (v_gid, v_bid, '8 英寸介质刻蚀机', '介质层刻蚀', '8 英寸介质刻蚀机，用于介质层刻蚀工艺。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '564 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '706 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '917 元/小时')
        ), 0),
    (v_gid, v_bid, '深硅刻蚀机', '深硅刻蚀', '深硅刻蚀机，用于深硅刻蚀工艺。',
        jsonb_build_array(
            jsonb_build_object('label', '收费（本单位）', 'value', '697 元/小时'),
            jsonb_build_object('label', '收费（校内）', 'value', '816 元/小时'),
            jsonb_build_object('label', '收费（校外）', 'value', '1056 元/小时')
        ), 1);

    -- ══════════════ 师生服务中心（B08）══════════════
    -- 这栋楼只有一层，所以侧边栏不按楼层分，只有一个「服务窗口」分类。
    v_bid := (SELECT id FROM public.building WHERE code = 'B08' AND school_id = 1);
    IF v_bid IS NOT NULL THEN
        -- 常见问题分类：固定排第一（sort_order = -1），开发者不能删改
        INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
        VALUES (v_bid, '常见问题', 'faq', -1)
        ON CONFLICT (building_id) WHERE kind = 'faq' DO NOTHING;

        SELECT id INTO v_gid FROM public.building_detail_group WHERE building_id = v_bid AND kind = 'faq';
        INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
        VALUES
        (v_gid, v_bid, '自助打印机怎么登录？',
            '刷校园卡或企业微信扫码',
            '成绩单、奖学金证书等材料可在自助打印机上打印。'
            || E'\n\n登录方式有两种：刷校园卡、企业微信扫码。',
            jsonb_build_array(
                jsonb_build_object('label', '登录方式', 'value', '刷校园卡、企业微信扫码')
            ), 0),
        (v_gid, v_bid, '盖章和申领资质证明需要提前申请吗？',
            '一般需要提前在线上申请，多由导师完成',
            '盖校长签字章、学校校章，以及申领科技项目申报所需的相关证明材料，一般都需要提前在线上申请。'
            || E'\n\n这部分工作一般由导师完成。',
            jsonb_build_array(
                jsonb_build_object('label', '前置要求', 'value', '需提前在线上申请'),
                jsonb_build_object('label', '一般由谁申请', 'value', '导师')
            ), 1);

        -- 服务窗口（整栋楼只有一层，不按楼层分）
        INSERT INTO public.building_detail_group (building_id, name, kind, sort_order)
        VALUES (v_bid, '服务窗口', 'normal', 1) RETURNING id INTO v_gid;
        INSERT INTO public.building_detail_item (group_id, building_id, name, summary, content, attrs, sort_order)
        VALUES
        (v_gid, v_bid, '身份证办理窗口',
            '校内派出所办事点',
            '师生服务中心设有派出所办事点，可办理身份证相关业务。',
            jsonb_build_array(
                jsonb_build_object('label', '窗口类型', 'value', '派出所办事点'),
                jsonb_build_object('label', '主要业务', 'value', '身份证办理')
            ), 0),
        (v_gid, v_bid, '材料自助打印窗口',
            '成绩单、奖学金证书等自助打印',
            '可自助打印成绩单、奖学金证书等材料。'
            || E'\n\n自助打印机登录方式：刷校园卡、企业微信扫码。',
            jsonb_build_array(
                jsonb_build_object('label', '主要业务', 'value', '成绩单、奖学金证书等材料打印'),
                jsonb_build_object('label', '登录方式', 'value', '刷校园卡、企业微信扫码')
            ), 1),
        (v_gid, v_bid, '盖章窗口',
            '校长签字章、学校校章',
            '可盖校长签字章、学校校章。'
            || E'\n\n需提前在线上申请，一般由导师完成该部分工作。',
            jsonb_build_array(
                jsonb_build_object('label', '主要业务', 'value', '校长签字章、学校校章'),
                jsonb_build_object('label', '前置要求', 'value', '需提前在线上申请，一般由导师完成')
            ), 2),
        (v_gid, v_bid, '资质证明申领窗口',
            '法人身份证复印件、学校资质证明',
            '可申领科技项目申报所需的相关证明材料，如校长（法人）身份证复印件、学校资质证明等。'
            || E'\n\n需提前在线上申请，一般由导师完成该部分工作。'
            || E'\n\n申领后一般当场加盖校长签字章、学校校章。',
            jsonb_build_array(
                jsonb_build_object('label', '主要业务', 'value', '法人身份证复印件、学校资质证明'),
                jsonb_build_object('label', '前置要求', 'value', '需提前在线上申请，一般由导师完成'),
                jsonb_build_object('label', '申领后', 'value', '一般当场加盖校长签字章、学校校章')
            ), 3);
    END IF;

    RAISE NOTICE '演示数据灌入完成';
END
$do$;
